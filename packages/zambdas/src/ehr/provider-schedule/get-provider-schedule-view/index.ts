import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Appointment,
  Encounter,
  FhirResource,
  HealthcareService,
  Location,
  Patient,
  Practitioner,
  PractitionerRole,
  Schedule,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  SCHEDULE_DISPLAY_NAME_EXTENSION_URL,
  ScheduleStrategy,
  ScheduleStrategyCoding,
  SERVICE_CATEGORY_SYSTEM,
} from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import {
  getGroupAllLocations,
  getPractitionerRoleAllCategories,
  isPractitionerRoleMemberOfGroup,
  parseServiceCategoryAbbreviation,
} from 'utils/lib/fhir/healthcareService';
import { scheduleStrategyForHealthcareService } from 'utils/lib/fhir/helpers';
import { getFirstName, getFullName, getLastName } from 'utils/lib/fhir/patient';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { resolveServiceCategoryAbbreviation } from 'utils/lib/helpers/helpers';
import {
  GetProviderScheduleViewInput,
  GetProviderScheduleViewInputSchema,
  GetProviderScheduleViewResponse,
  ProviderScheduleDay,
  ProviderScheduleElsewhere,
  ProviderScheduleGroup,
  ProviderScheduleItem,
  ProviderScheduleProvider,
  ProviderScheduleService,
  ProviderScheduleVisit,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { ALL_EHR_STAFF_ROLES } from 'utils/lib/types/api/user.types';
import { toScheduleTimeRanges } from 'utils/lib/utils/scheduleRanges';
import {
  getScheduleAtLocationId,
  getScheduleExtension,
  getTimezone,
  ScheduleExtension,
} from 'utils/lib/utils/scheduleUtils';
import { getInPersonVisitStatus } from 'utils/lib/utils/visitUtils';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { fetchServiceCategoryCatalog } from '../../../shared/pdf/service-category-catalog';
import { ServiceCategoryCatalogEntry } from '../../../shared/pdf/types';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';
import { capacityForDate, isCopiedDay, normalRangesForWeekday, resolveDay, WEEKDAYS } from '../shared';

let m2mToken: string;

const ZAMBDA_NAME = 'get-provider-schedule-view';
const ACTOR_CHUNK_SIZE = 50;
const HIDDEN_APPOINTMENT_STATUSES: Appointment['status'][] = ['cancelled', 'entered-in-error'];
/** Groups shown on the Schedule page; pools-locations and pools-all groups are not. */
const SHOWN_STRATEGIES = [ScheduleStrategy.owns, ScheduleStrategy.poolsProviders] as const;

/**
 * Hours and visits for the provider-centric Schedule page: per provider (Practitioner) → each active
 * PractitionerRole schedule → each date, plus the groups at the picked locations: a group that owns a schedule
 * with that schedule's hours, capacity and visits, and a group that pools providers with its members. Staff roles
 * only. Every FHIR query is built here from validated ids and from ids read off the FHIR results; nothing the
 * client sends goes into a search string.
 */
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, ...params } = validateWithSchema(GetProviderScheduleViewInputSchema, input);
  await requireUserWithRole(getUserToken(input), secrets, ALL_EHR_STAFF_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface LoadedSchedule {
  schedule: Schedule & { id: string };
  extension: ScheduleExtension;
  /** "PractitionerRole/<id>" or "HealthcareService/<id>": the Appointment participant visits are found by. */
  actorRef: string;
  role?: PractitionerRole & { id: string };
  group?: HealthcareService & { id: string };
  timezone: string;
}

type ShownStrategy = (typeof SHOWN_STRATEGIES)[number];

const shownStrategy = (hs: HealthcareService): ShownStrategy | undefined => {
  const strategy = scheduleStrategyForHealthcareService(hs);
  return SHOWN_STRATEGIES.find((s) => s === strategy);
};

export const performEffect = async (
  oystehr: Oystehr,
  input: GetProviderScheduleViewInput
): Promise<GetProviderScheduleViewResponse> => {
  const { startDate, endDate, locationIds, scheduleOwnerIds, supervisorApprovalEnabled } = input;
  const picks = scheduleOwnerIds && new Set(scheduleOwnerIds);
  const pickedLocationRefs = locationIds && new Set(locationIds.map((id) => `Location/${id}`));

  // Every provider schedule at the locations; the picks are applied below so a pooled group's members stay
  // available for its column even when only the group is picked.
  const roleParams = [
    { name: 'active', value: 'true' },
    { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
    { name: '_include', value: 'PractitionerRole:practitioner' },
    { name: '_include', value: 'PractitionerRole:location' },
    { name: '_include', value: 'PractitionerRole:service' },
  ];
  if (locationIds) roleParams.push({ name: 'location', value: locationIds.map((id) => `Location/${id}`).join(',') });

  const [roleResources, groupResources, catalog] = await Promise.all([
    getAllFhirSearchPages<FhirResource>({ resourceType: 'PractitionerRole', params: roleParams }, oystehr),
    getAllFhirSearchPages<FhirResource>(
      {
        resourceType: 'HealthcareService',
        params: [
          {
            name: 'characteristic',
            value: [ScheduleStrategyCoding.owns.fullParam, ScheduleStrategyCoding.poolsProviders.fullParam].join(','),
          },
          { name: '_include', value: 'HealthcareService:location' },
          { name: '_revinclude', value: 'Schedule:actor:HealthcareService' },
        ],
      },
      oystehr
    ),
    fetchServiceCategoryCatalog(oystehr),
  ]);
  const byRef = new Map([...roleResources, ...groupResources].map((r) => [`${r.resourceType}/${r.id}`, r]));
  const roles = roleResources.filter(
    (r): r is PractitionerRole & { id: string } => r.resourceType === 'PractitionerRole' && !!r.id && r.active !== false
  );
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const inactiveLocationIds = new Set(
    [...byRef.values()].flatMap((r) => (r.resourceType === 'Location' && r.status === 'inactive' && r.id ? [r.id] : []))
  );

  // Groups at the picked locations (a pooled group set to all locations counts everywhere), picked or all.
  const groups = groupResources.filter((r): r is HealthcareService & { id: string } => {
    if (r.resourceType !== 'HealthcareService' || !r.id || r.active === false) return false;
    const strategy = shownStrategy(r);
    if (!strategy || (picks && !picks.has(r.id))) return false;
    const here =
      !pickedLocationRefs || (r.location ?? []).some((l) => !!l.reference && pickedLocationRefs.has(l.reference));
    return here || (strategy === ScheduleStrategy.poolsProviders && getGroupAllLocations(r) === true);
  });
  const groupById = new Map(groups.map((g) => [g.id, g]));

  // Members of each pooled group among the roles at the picked locations.
  const membersByGroup = new Map<string, Set<string>>();
  for (const group of groups) {
    if (shownStrategy(group) !== ScheduleStrategy.poolsProviders) continue;
    const allLocationsFlag = getGroupAllLocations(group) === true;
    const members = new Set<string>();
    for (const role of roles) {
      const practitionerId = getIdFromReference(role.practitioner?.reference);
      if (practitionerId && isPractitionerRoleMemberOfGroup({ role, group, allLocationsFlag, inactiveLocationIds })) {
        members.add(practitionerId);
      }
    }
    membersByGroup.set(group.id, members);
  }
  const poolMemberIds = new Set([...membersByGroup.values()].flatMap((m) => [...m]));
  const keepProvider = (practitionerId: string): boolean =>
    !picks || picks.has(practitionerId) || poolMemberIds.has(practitionerId);

  const loaded: LoadedSchedule[] = [];
  for (const r of [...roleResources, ...groupResources]) {
    if (r.resourceType !== 'Schedule' || !r.id || r.active === false) continue;
    const schedule = r as Schedule & { id: string };
    const actorRef = schedule.actor?.[0]?.reference ?? '';
    const actorId = getIdFromReference(actorRef) ?? '';
    const extension = getScheduleExtension(schedule);
    if (!extension) continue;
    const role = actorRef.startsWith('PractitionerRole/') ? roleById.get(actorId) : undefined;
    const group = actorRef.startsWith('HealthcareService/') ? groupById.get(actorId) : undefined;
    if (role && keepProvider(getIdFromReference(role.practitioner?.reference) ?? '')) {
      loaded.push({ schedule, extension, actorRef, role, timezone: getTimezone(schedule) });
    } else if (group && shownStrategy(group) === ScheduleStrategy.owns) {
      loaded.push({ schedule, extension, actorRef, group, timezone: getTimezone(schedule) });
    }
  }

  const dates = datesBetween(startDate, endDate);
  const visitsBySchedule = await loadVisits(
    oystehr,
    loaded,
    startDate,
    endDate,
    supervisorApprovalEnabled ?? false,
    catalog
  );

  const providers = new Map<string, ProviderScheduleProvider>();
  // Last name, then first name (req 4); names still show first name first.
  const sortKeys = new Map<string, string[]>();
  const groupItems = new Map<string, ProviderScheduleGroup>();
  for (const item of loaded) {
    const visits = visitsBySchedule.get(item.schedule.id) ?? [];
    if (item.role) {
      const practitionerRef = item.role.practitioner?.reference;
      const practitioner = practitionerRef ? (byRef.get(practitionerRef) as Practitioner | undefined) : undefined;
      const locationRef = item.role.location?.[0]?.reference;
      const location = locationRef ? (byRef.get(locationRef) as (Location & { id: string }) | undefined) : undefined;
      if (!practitioner?.id || !location?.id) continue;

      const provider = providers.get(practitioner.id) ?? {
        practitionerId: practitioner.id,
        name: getFullName(practitioner),
        schedules: [],
      };
      providers.set(practitioner.id, provider);
      sortKeys.set(practitioner.id, [getLastName(practitioner) ?? '', getFirstName(practitioner) ?? '', provider.name]);
      provider.schedules.push(makeScheduleItem(item, location, byRef, dates, visits));
    } else if (item.group) {
      // A group's schedule shows at the office it was set up at. One made before that was stored shows
      // at the picked office the group lists first.
      const office = getScheduleAtLocationId(item.schedule);
      const locationRef = (office ? [{ reference: `Location/${office}` }] : item.group.location ?? []).find(
        (l) => !!l.reference && (!pickedLocationRefs || pickedLocationRefs.has(l.reference))
      )?.reference;
      const location = locationRef ? (byRef.get(locationRef) as (Location & { id: string }) | undefined) : undefined;
      if (!location?.id) continue;
      const groupItem = groupItems.get(item.group.id) ?? {
        groupId: item.group.id,
        name: item.group.name ?? '',
        strategy: 'owns' as const,
        schedules: [],
        memberPractitionerIds: [],
      };
      groupItems.set(item.group.id, groupItem);
      groupItem.schedules.push(makeScheduleItem(item, location, byRef, dates, visits, catalog));
    }
  }
  for (const [groupId, members] of membersByGroup) {
    const memberPractitionerIds = [...members].filter((id) => providers.has(id));
    if (memberPractitionerIds.length === 0) continue;
    groupItems.set(groupId, {
      groupId,
      name: groupById.get(groupId)?.name ?? '',
      strategy: 'pools-providers',
      schedules: [],
      memberPractitionerIds,
    });
  }

  if (locationIds && providers.size > 0) {
    const elsewhere = await loadElsewhere(oystehr, [...providers.keys()], locationIds, dates);
    for (const [id, list] of elsewhere) {
      const provider = providers.get(id);
      if (provider) provider.elsewhere = list;
    }
  }

  const byName = (a: ProviderScheduleProvider, b: ProviderScheduleProvider): number => {
    const [keyA, keyB] = [sortKeys.get(a.practitionerId)!, sortKeys.get(b.practitionerId)!];
    return keyA.map((part, i) => part.localeCompare(keyB[i])).find((c) => c !== 0) ?? 0;
  };
  return {
    providers: [...providers.values()].sort(byName),
    groups: [...groupItems.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
};

/**
 * Working hours of the shown providers at the locations not picked, per date, so the page can show them as
 * "At <office>". Only location names and hours; no visits are loaded. Practitioner ids come from the FHIR results.
 */
const loadElsewhere = async (
  oystehr: Oystehr,
  practitionerIds: string[],
  pickedLocationIds: string[],
  dates: string[]
): Promise<Map<string, ProviderScheduleElsewhere[]>> => {
  const picked = new Set(pickedLocationIds.map((id) => `Location/${id}`));
  const resources: FhirResource[] = [];
  for (let i = 0; i < practitionerIds.length; i += ACTOR_CHUNK_SIZE) {
    resources.push(
      ...(await getAllFhirSearchPages<FhirResource>(
        {
          resourceType: 'PractitionerRole',
          params: [
            {
              name: 'practitioner',
              value: practitionerIds
                .slice(i, i + ACTOR_CHUNK_SIZE)
                .map((id) => `Practitioner/${id}`)
                .join(','),
            },
            { name: 'active', value: 'true' },
            { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
            { name: '_include', value: 'PractitionerRole:location' },
          ],
        },
        oystehr
      ))
    );
  }
  const byRef = new Map(resources.map((r) => [`${r.resourceType}/${r.id}`, r]));
  const result = new Map<string, ProviderScheduleElsewhere[]>();
  for (const r of resources) {
    if (r.resourceType !== 'Schedule' || r.active === false) continue;
    const role = byRef.get(r.actor?.[0]?.reference ?? '') as PractitionerRole | undefined;
    const locationRef = role?.location?.[0]?.reference;
    const practitionerId = getIdFromReference(role?.practitioner?.reference);
    const extension = getScheduleExtension(r);
    if (!role || role.active === false || !locationRef || picked.has(locationRef) || !practitionerId || !extension) {
      continue;
    }
    const locationName = (byRef.get(locationRef) as Location | undefined)?.name ?? '';
    const list = result.get(practitionerId) ?? [];
    for (const date of dates) {
      const { ranges } = resolveDay(extension, date);
      if (ranges.length) list.push({ date, locationName, ranges: toScheduleTimeRanges(ranges) });
    }
    result.set(practitionerId, list);
  }
  return result;
};

/** The services a group offers: its `type[]` service-category codes looked up in the catalog; none listed = all. */
const groupServices = (
  group: HealthcareService,
  catalog: ServiceCategoryCatalogEntry[]
): { allServices: boolean; services: ProviderScheduleService[] } => {
  const codes = (group.type ?? []).flatMap((t) => t.coding ?? []).flatMap((c) => (c.code ? [c.code] : []));
  const services = codes.flatMap((code) => {
    const entry = catalog.find((c) => c.code === code);
    return entry?.id ? [{ id: entry.id, name: entry.name, abbreviation: entry.abbreviation }] : [];
  });
  return { allServices: codes.length === 0, services };
};

const makeScheduleItem = (
  item: LoadedSchedule,
  location: Location & { id: string },
  byRef: Map<string, FhirResource>,
  dates: string[],
  visits: { date: string; visit: ProviderScheduleVisit }[],
  catalog: ServiceCategoryCatalogEntry[] = []
): ProviderScheduleItem => {
  const { schedule, extension, role, group, timezone } = item;
  const offered = role
    ? {
        allServices: getPractitionerRoleAllCategories(role),
        services: (role.healthcareService ?? []).flatMap((ref) => {
          const hs = ref.reference ? (byRef.get(ref.reference) as HealthcareService | undefined) : undefined;
          return hs?.id ? [{ id: hs.id, name: hs.name ?? '', abbreviation: parseServiceCategoryAbbreviation(hs) }] : [];
        }),
      }
    : groupServices(group!, catalog);
  const displayName = role?.extension
    ?.find((ext) => ext.url === SCHEDULE_DISPLAY_NAME_EXTENSION_URL)
    ?.valueString?.trim();
  const normalWeek = Object.fromEntries(
    WEEKDAYS.map((weekday) => [weekday, toScheduleTimeRanges(normalRangesForWeekday(extension, weekday))])
  ) as ProviderScheduleItem['normalWeek'];

  const days: ProviderScheduleDay[] = dates.map((date) => {
    const resolved = resolveDay(extension, date);
    return {
      date,
      ranges: toScheduleTimeRanges(resolved.ranges),
      ...(resolved.closedDate && { closed: 'closed-date' as const }),
      changed: resolved.changed,
      ...(isCopiedDay(extension, date) && { copied: true }),
      visits: visits.filter((v) => v.date === date).map((v) => v.visit),
      ...(group && {
        capacity: capacityForDate(extension, date).map((c) => ({ ...toScheduleTimeRanges([c])[0], count: c.count })),
      }),
    };
  });

  return {
    scheduleId: schedule.id,
    ...(role && { practitionerRoleId: role.id }),
    locationId: location.id,
    locationName: location.name ?? '',
    ...(displayName && { displayName }),
    ...offered,
    timezone,
    normalWeek,
    days,
  };
};

const datesBetween = (startDate: string, endDate: string): string[] => {
  const out: string[] = [];
  for (let d = DateTime.fromISO(startDate); d.toISODate()! <= endDate; d = d.plus({ days: 1 }))
    out.push(d.toISODate()!);
  return out;
};

/** Visits on the loaded schedules in the date range, keyed by schedule id, each with its local date. */
const loadVisits = async (
  oystehr: Oystehr,
  loaded: LoadedSchedule[],
  startDate: string,
  endDate: string,
  supervisorApprovalEnabled: boolean,
  catalog: ServiceCategoryCatalogEntry[]
): Promise<Map<string, { date: string; visit: ProviderScheduleVisit }[]>> => {
  const result = new Map<string, { date: string; visit: ProviderScheduleVisit }[]>();
  if (loaded.length === 0) return result;

  const zones = [...new Set(loaded.map((l) => l.timezone))];
  const from = DateTime.min(...zones.map((zone) => DateTime.fromISO(startDate, { zone }).startOf('day')))!;
  const to = DateTime.max(
    ...zones.map((zone) => DateTime.fromISO(endDate, { zone }).plus({ days: 1 }).startOf('day'))
  )!;
  const scheduleByActorRef = new Map(loaded.map((l) => [l.actorRef, l]));
  const actorRefs = [...scheduleByActorRef.keys()];

  const resources: FhirResource[] = [];
  for (let i = 0; i < actorRefs.length; i += ACTOR_CHUNK_SIZE) {
    resources.push(
      ...(await getAllFhirSearchPages<FhirResource>(
        {
          resourceType: 'Appointment',
          params: [
            { name: 'actor', value: actorRefs.slice(i, i + ACTOR_CHUNK_SIZE).join(',') },
            { name: 'date', value: `ge${from.toUTC().toISO()}` },
            { name: 'date', value: `lt${to.toUTC().toISO()}` },
            { name: '_include', value: 'Appointment:patient' },
            { name: '_revinclude', value: 'Encounter:appointment' },
          ],
        },
        oystehr
      ))
    );
  }

  const patients = new Map(
    resources.filter((r): r is Patient => r.resourceType === 'Patient').map((p) => [`Patient/${p.id}`, p])
  );
  const encounterByAppointment = new Map<string, Encounter>();
  for (const r of resources) {
    if (r.resourceType !== 'Encounter') continue;
    const appointmentId = getIdFromReference(r.appointment?.[0]?.reference);
    if (appointmentId) encounterByAppointment.set(appointmentId, r);
  }

  for (const r of resources) {
    if (r.resourceType !== 'Appointment' || !r.id || !r.start || HIDDEN_APPOINTMENT_STATUSES.includes(r.status))
      continue;
    const appointment = r as Appointment & { id: string; start: string };
    const owner = appointment.participant
      .map((p) => scheduleByActorRef.get(p.actor?.reference ?? ''))
      .find((l): l is LoadedSchedule => !!l);
    const patientRef = appointment.participant.find((p) => p.actor?.reference?.startsWith('Patient/'))?.actor
      ?.reference;
    const patient = patientRef ? patients.get(patientRef) : undefined;
    if (!owner || !patient?.id) continue;

    const start = DateTime.fromISO(appointment.start).setZone(owner.timezone);
    const date = start.toISODate()!;
    if (date < startDate || date > endDate) continue;
    const end = appointment.end ? DateTime.fromISO(appointment.end) : undefined;
    const serviceCategoryCode = appointment.serviceCategory
      ?.flatMap((cc) => cc.coding ?? [])
      .find((c) => c.system === SERVICE_CATEGORY_SYSTEM)?.code;
    const encounter = encounterByAppointment.get(appointment.id);

    const visit: ProviderScheduleVisit = {
      appointmentId: appointment.id,
      patientId: patient.id,
      patientName: getFullName(patient),
      ...(serviceCategoryCode && {
        serviceCategoryCode,
        serviceAbbreviation: resolveServiceCategoryAbbreviation(serviceCategoryCode, catalog),
      }),
      ...(appointment.description && { reasonForVisit: appointment.description }),
      start: appointment.start,
      lengthMinutes: end ? Math.round(end.diff(start, 'minutes').minutes) : appointment.minutesDuration ?? 0,
      status: encounter ? getInPersonVisitStatus(appointment, encounter, supervisorApprovalEnabled) : 'unknown',
    };
    const list = result.get(owner.schedule.id) ?? [];
    list.push({ date, visit });
    result.set(owner.schedule.id, list);
  }
  for (const list of result.values()) {
    list.sort((a, b) => DateTime.fromISO(a.visit.start).toMillis() - DateTime.fromISO(b.visit.start).toMillis());
  }
  return result;
};

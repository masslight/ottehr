import { DateTime } from 'luxon';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  GetProviderScheduleViewResponse,
  ProviderScheduleItem,
  ProviderScheduleProvider,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { isValidUUID } from 'utils/lib/validation/helper';
import { FindRoom } from '../components/ScheduleCards';
import { useProviderScheduleViewQuery } from '../providerSchedule.queries';
import {
  bookingWarnings,
  buildProviderDay,
  formatDate,
  formatTime,
  minutesOnDate,
  nowIn,
  ProviderDay,
  rangesOnDate,
  scheduleOffers,
} from '../scheduleModel';

export interface ScheduleBooking {
  /** "Avery Lin · Northside" */
  whereLabel: string;
  /** "Thu, Nov 19 at 9:40am CST" */
  whenLabel: string;
  startISO: string;
  date: string;
  /** Length picked on the Schedule page's booking card (L2); unset = the service's Duration. */
  lengthMinutes?: number;
  loading: boolean;
  /** False when the provider has no schedule at the location any more. */
  found: boolean;
  /** Whether the provider's schedules there offer a service (by its HealthcareService id). */
  offers: (serviceFhirId?: string) => boolean;
  /** "Check before booking" warnings for the picked service's length (req 41, 43, 15). */
  warnings: (lengthMinutes: number, serviceFhirId?: string) => string[];
  /** The provider's own schedule to book — never a group (A11): one offering the service, open then if any is. */
  scheduleFor: (lengthMinutes: number, serviceFhirId?: string) => ProviderScheduleItem | undefined;
  /** The same warnings from freshly reloaded hours and visits, right before saving. */
  freshWarnings: (lengthMinutes: number, serviceFhirId?: string) => Promise<string[]>;
  /** Back to the Schedule with Find room as it was (Cancel, the Schedule breadcrumb). */
  returnUrl: string;
  /** Back to the Schedule with Find room off (after a saved visit). */
  doneUrl: string;
}

/** The Schedule page's Day for `date`, with Find room set as given. */
export const scheduleReturnUrl = (date: string, findRoom?: FindRoom): string => {
  const service = findRoom?.service && findRoom.serviceId;
  const params = new URLSearchParams({
    view: 'day',
    date,
    ...(findRoom && { fit: service ? 'service' : String(findRoom.length) }),
    ...(findRoom?.serviceId && { fitType: findRoom.serviceId }),
    ...(service && findRoom.back && { fitBack: String(findRoom.back) }),
  });
  return `/schedule?${params.toString()}`;
};

// A service id (the Schedule page checks it against its catalog); nothing else rides along in the URL.
const SERVICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The provider, or a group that owns its schedule shaped like one, so the same day model applies. */
const findOwner = (
  data: GetProviderScheduleViewResponse | undefined,
  ownerId: string
): ProviderScheduleProvider | undefined => {
  const provider = data?.providers.find((p) => p.practitionerId === ownerId);
  if (provider) return provider;
  const group = data?.groups?.find((g) => g.groupId === ownerId && g.strategy === 'owns');
  return group && { practitionerId: group.groupId, name: group.name, schedules: group.schedules };
};

/**
 * The time staff picked on the Schedule page (Add Visit keeps it even when it isn't an open time, req 41).
 * Reads `scheduleProvider`, `scheduleLocation`, `scheduleStart` and `scheduleLength` from the URL; the ids only
 * go to get-provider-schedule-view, which validates them and checks the caller's role.
 */
export const useScheduleBooking = (): ScheduleBooking | undefined => {
  const [searchParams] = useSearchParams();
  // The schedule's owner: a provider, or a group that owns its schedule (scheduleGroup).
  const ownerId = searchParams.get('scheduleProvider') ?? searchParams.get('scheduleGroup') ?? '';
  const locationId = searchParams.get('scheduleLocation') ?? '';
  const startParam = searchParams.get('scheduleStart') ?? '';
  const lengthParam = Number(searchParams.get('scheduleLength'));
  const lengthMinutes = Number.isInteger(lengthParam) && lengthParam > 0 ? lengthParam : undefined;
  const fitParam = Number(searchParams.get('scheduleFit'));
  const fitType = searchParams.get('scheduleFitType') ?? '';
  const fitService = searchParams.get('scheduleFitService') === '1';
  const fitBack = Number(searchParams.get('scheduleFitBack'));
  const findRoom =
    Number.isInteger(fitParam) && fitParam > 0
      ? {
          length: fitParam,
          ...(SERVICE_ID.test(fitType) && { serviceId: fitType }),
          ...(fitService && { service: true }),
          ...(Number.isInteger(fitBack) && fitBack > 0 && { back: fitBack }),
        }
      : undefined;
  const start = DateTime.fromISO(startParam, { setZone: true });
  const valid = isValidUUID(ownerId) && isValidUUID(locationId) && start.isValid;
  const date = valid ? start.toISODate()! : '';

  const query = useProviderScheduleViewQuery(
    valid ? { startDate: date, endDate: date, locationIds: [locationId], scheduleOwnerIds: [ownerId] } : undefined
  );
  const provider = useMemo(() => findOwner(query.data, ownerId), [query.data, ownerId]);
  const day: ProviderDay | undefined = useMemo(
    () => (provider ? buildProviderDay(provider, date, true) : undefined),
    [provider, date]
  );
  const minute = day ? minutesOnDate(startParam, date, day.timezone) : 0;
  const { refetch } = query;
  const freshWarnings = useCallback(
    async (lengthMinutes: number, serviceFhirId?: string): Promise<string[]> => {
      const fresh = findOwner((await refetch()).data, ownerId);
      if (!fresh) return [];
      const freshDay = buildProviderDay(fresh, date, true);
      return bookingWarnings(
        freshDay,
        minutesOnDate(startParam, date, freshDay.timezone),
        lengthMinutes,
        serviceFhirId,
        nowIn(freshDay.timezone)
      );
    },
    [refetch, ownerId, date, startParam]
  );

  const loading = query.isLoading;
  return useMemo(() => {
    if (!valid) return undefined;
    const schedules = provider?.schedules ?? [];
    // The office's time, labelled with its timezone ("8:30am CST"), as Add Visit books in office time.
    const timezone = schedules[0]?.timezone;
    const at = timezone ? start.setZone(timezone) : start;
    return {
      whereLabel: provider ? `${provider.name} · ${schedules[0]?.locationName ?? ''}` : '',
      whenLabel: `${formatDate(at.toISODate()!)} at ${formatTime(at.hour * 60 + at.minute)}${
        timezone ? ` ${at.toFormat('ZZZZ')}` : ''
      }`,
      startISO: startParam,
      date,
      ...(lengthMinutes && { lengthMinutes }),
      loading,
      found: !!provider && schedules.length > 0,
      offers: (serviceFhirId?: string) => schedules.some((s) => scheduleOffers(s, serviceFhirId)),
      warnings: (lengthMinutes: number, serviceFhirId?: string) =>
        day ? bookingWarnings(day, minute, lengthMinutes, serviceFhirId, nowIn(day.timezone)) : [],
      scheduleFor: (lengthMinutes: number, serviceFhirId?: string) => {
        const offering = schedules.filter((s) => scheduleOffers(s, serviceFhirId));
        const fits = (s: ProviderScheduleItem, len: number): boolean =>
          rangesOnDate(s, date).some((r) => minute >= r.start && minute + len <= r.end);
        return offering.find((s) => fits(s, lengthMinutes)) ?? offering.find((s) => fits(s, 1)) ?? offering[0];
      },
      freshWarnings,
      returnUrl: scheduleReturnUrl(date, findRoom),
      doneUrl: scheduleReturnUrl(date),
    };
    // `start` and `findRoom` are derived from the URL params
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    valid,
    provider,
    day,
    minute,
    date,
    startParam,
    lengthMinutes,
    loading,
    freshWarnings,
    fitParam,
    fitType,
    fitService,
    fitBack,
  ]);
};

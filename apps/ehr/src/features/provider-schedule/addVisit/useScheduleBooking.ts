import { DateTime } from 'luxon';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ProviderScheduleItem } from 'utils/lib/types/api/schedules/provider-schedule';
import { isValidUUID } from 'utils/lib/validation/helper';
import { useProviderScheduleViewQuery } from '../providerSchedule.queries';
import {
  bookingWarnings,
  buildProviderDay,
  formatDate,
  formatTime,
  minutesOnDate,
  ProviderDay,
  rangesOnDate,
} from '../scheduleModel';

export interface ScheduleBooking {
  /** "Avery Lin · Northside" */
  whereLabel: string;
  /** "Thu, Nov 19 at 9:40am" */
  whenLabel: string;
  startISO: string;
  date: string;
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
}

const offersService = (schedule: ProviderScheduleItem, serviceFhirId?: string): boolean =>
  schedule.allServices || (!!serviceFhirId && schedule.services.some((s) => s.id === serviceFhirId));

/**
 * The time staff picked on the Schedule page (Add Visit keeps it even when it isn't an open time, req 41).
 * Reads `scheduleProvider`, `scheduleLocation` and `scheduleStart` from the URL; the ids only go to
 * get-provider-schedule-view, which validates them and checks the caller's role.
 */
export const useScheduleBooking = (): ScheduleBooking | undefined => {
  const [searchParams] = useSearchParams();
  const practitionerId = searchParams.get('scheduleProvider') ?? '';
  const locationId = searchParams.get('scheduleLocation') ?? '';
  const startParam = searchParams.get('scheduleStart') ?? '';
  const start = DateTime.fromISO(startParam, { setZone: true });
  const valid = isValidUUID(practitionerId) && isValidUUID(locationId) && start.isValid;
  const date = valid ? start.toISODate()! : '';

  const query = useProviderScheduleViewQuery(
    valid ? { startDate: date, endDate: date, locationIds: [locationId], practitionerId } : undefined
  );
  const provider = query.data?.providers.find((p) => p.practitionerId === practitionerId);
  const day: ProviderDay | undefined = useMemo(
    () => (provider ? buildProviderDay(provider, date, true) : undefined),
    [provider, date]
  );
  const minute = day ? minutesOnDate(startParam, date, day.timezone) : 0;
  const { refetch } = query;
  const freshWarnings = useCallback(
    async (lengthMinutes: number, serviceFhirId?: string): Promise<string[]> => {
      const fresh = (await refetch()).data?.providers.find((p) => p.practitionerId === practitionerId);
      if (!fresh) return [];
      const freshDay = buildProviderDay(fresh, date, true);
      return bookingWarnings(
        freshDay,
        minutesOnDate(startParam, date, freshDay.timezone),
        lengthMinutes,
        serviceFhirId
      );
    },
    [refetch, practitionerId, date, startParam]
  );

  const loading = query.isLoading;
  return useMemo(() => {
    if (!valid) return undefined;
    const schedules = provider?.schedules ?? [];
    return {
      whereLabel: provider ? `${provider.name} · ${schedules[0]?.locationName ?? ''}` : '',
      whenLabel: `${formatDate(date)} at ${formatTime(start.hour * 60 + start.minute)}`,
      startISO: startParam,
      date,
      loading,
      found: !!provider && schedules.length > 0,
      offers: (serviceFhirId?: string) => schedules.some((s) => offersService(s, serviceFhirId)),
      warnings: (lengthMinutes: number, serviceFhirId?: string) =>
        day ? bookingWarnings(day, minute, lengthMinutes, serviceFhirId) : [],
      scheduleFor: (lengthMinutes: number, serviceFhirId?: string) => {
        const offering = schedules.filter((s) => offersService(s, serviceFhirId));
        const fits = (s: ProviderScheduleItem, len: number): boolean =>
          rangesOnDate(s, date).some((r) => minute >= r.start && minute + len <= r.end);
        return offering.find((s) => fits(s, lengthMinutes)) ?? offering.find((s) => fits(s, 1)) ?? offering[0];
      },
      freshWarnings,
    };
    // `start` is derived from startParam
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, provider, day, minute, date, startParam, loading, freshWarnings]);
};

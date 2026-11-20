import { Capacity, ScheduleExtension } from 'utils/lib/utils/scheduleUtils';

interface StoredDay {
  hours?: Capacity[];
  ranges?: unknown;
  workingDay?: boolean;
}

/**
 * The weekdays and override dates of a provider schedule that book by a "Provider Capacity" other than 1, e.g.
 * ["monday 9:00=2, 10:00=0.5", "12/1/2026 8:00=0.5"]. Reads `providers`, else `capacity` / 4 (older schedules
 * store only `capacity`; 4 means 1). Skips days saved with start and end rows (their hours are ignored), Not
 * working weekdays, and hours set to 0 (they stay blocked).
 */
export const offCapacityDays = (extension: Pick<ScheduleExtension, 'schedule' | 'scheduleOverrides'>): string[] => {
  const days: [string, StoredDay][] = [
    ...Object.entries(extension.schedule ?? {}),
    ...Object.entries(extension.scheduleOverrides ?? {}),
  ];
  return days.flatMap(([label, day]) => {
    if (Array.isArray(day.ranges) || day.workingDay === false) return [];
    const odd = (day.hours ?? [])
      .map((h) => ({ hour: h.hour, value: h.providers ?? (h.capacity ?? 0) / 4 }))
      .filter((h) => h.value > 0 && h.value !== 1);
    return odd.length ? [`${label} ${odd.map((h) => `${h.hour}:00=${h.value}`).join(', ')}`] : [];
  });
};

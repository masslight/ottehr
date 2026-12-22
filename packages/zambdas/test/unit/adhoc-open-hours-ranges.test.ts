import { Schedule } from 'fhir/r4b';
import { SCHEDULE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { makeProviderScheduleDay } from 'utils/lib/utils/scheduleRanges';
import { describe, expect, it } from 'vitest';
import { openHoursOnDay } from '../../src/shared/adhoc-datasets/encounters/helpers';

const H = (h: number, m = 0): number => h * 60 + m;

describe('ad hoc "open hours on day" with 10-minute ranges', () => {
  it('sums the ranges instead of close − open', () => {
    const day = makeProviderScheduleDay([
      { start: H(8, 30), end: H(12) },
      { start: H(13, 50), end: H(16, 30) },
    ]);
    const schedule: Schedule = {
      resourceType: 'Schedule',
      actor: [{ reference: 'PractitionerRole/pr-1' }],
      extension: [
        {
          url: SCHEDULE_EXTENSION_URL,
          valueString: JSON.stringify({
            schedule: {
              monday: day,
              tuesday: day,
              wednesday: day,
              thursday: day,
              friday: day,
              saturday: day,
              sunday: day,
            },
            scheduleOverrides: {},
            closures: [],
          }),
        },
      ],
    };
    // 3.5 h + 2 h 40 min = 6 h 10 min
    expect(openHoursOnDay(schedule, '2025-01-06T15:00:00.000Z', 'America/New_York')).toBeCloseTo(370 / 60, 5);
  });
});

import { describe, expect, it } from 'vitest';
import { offCapacityDays } from '../../src/scripts/list-provider-capacity-schedules.helpers';

const legacy = (hours: { hour: number; capacity: number; providers?: number }[], workingDay = true): any => ({
  open: 8,
  close: 17,
  openingBuffer: 0,
  closingBuffer: 0,
  workingDay,
  hours,
});

describe('offCapacityDays', () => {
  it('lists hours whose Provider Capacity is not 1, reading capacity / 4 when providers is missing', () => {
    expect(
      offCapacityDays({
        schedule: {
          monday: legacy([
            { hour: 9, capacity: 8, providers: 2 },
            { hour: 10, capacity: 2 },
            { hour: 11, capacity: 4 },
            { hour: 12, capacity: 0, providers: 0 },
          ]),
          tuesday: legacy([{ hour: 9, capacity: 4, providers: 1 }]),
          wednesday: legacy([{ hour: 9, capacity: 8 }], false),
          thursday: { ...legacy([{ hour: 9, capacity: 8 }]), ranges: [{ start: '09:00', end: '10:00' }] },
        } as any,
        scheduleOverrides: { '12/1/2026': legacy([{ hour: 8, capacity: 2, providers: 0.5 }]) },
      })
    ).toEqual(['monday 9:00=2, 10:00=0.5', '12/1/2026 8:00=0.5']);
  });
});

import { describe, expect, it } from 'vitest';
import { dayChipBackground, dayChipTextColor } from './scheduled-outreach-config';

const days = (daysAfter: number): Parameters<typeof dayChipBackground>[0] => ({ event: 'invoice-issued', daysAfter });

describe('outreach day chip colours', () => {
  it('change with the day up to 90 days and stay the same after', () => {
    expect(dayChipBackground(days(45))).not.toBe(dayChipBackground(days(0)));
    expect(dayChipBackground(days(90))).not.toBe(dayChipBackground(days(45)));
    expect(dayChipBackground(days(365))).toBe(dayChipBackground(days(90)));
    expect(dayChipTextColor(days(45))).not.toBe(dayChipTextColor(days(0)));
    expect(dayChipTextColor(days(365))).toBe(dayChipTextColor(days(90)));
  });

  it('count hours and minutes as parts of a day', () => {
    expect(dayChipBackground({ event: 'discharge-time', daysAfter: 1080, timeUnit: 'hours' })).toBe(
      dayChipBackground(days(45))
    );
    expect(dayChipBackground({ event: 'discharge-time', daysAfter: 64800, timeUnit: 'minutes' })).toBe(
      dayChipBackground(days(45))
    );
  });
});

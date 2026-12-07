import { describe, expect, it } from 'vitest';
import { dayChipBackground, dayChipTextColor } from './scheduled-outreach-config';

describe('outreach day chip colours', () => {
  it('runs from green on day 0 to purple at 90 days and stays there', () => {
    expect(dayChipBackground({ event: 'invoice-issued', daysAfter: 0 })).toBe('hsl(140, 60%, 90%)');
    expect(dayChipTextColor({ event: 'invoice-issued', daysAfter: 45 })).toBe('hsl(210, 50%, 30%)');
    expect(dayChipBackground({ event: 'invoice-due', daysAfter: 90 })).toBe('hsl(280, 60%, 90%)');
    expect(dayChipBackground({ event: 'invoice-due', daysAfter: 365 })).toBe('hsl(280, 60%, 90%)');
  });

  it('counts hours and minutes as parts of a day', () => {
    expect(dayChipBackground({ event: 'discharge-time', daysAfter: 1080, timeUnit: 'hours' })).toBe(
      'hsl(210, 60%, 90%)'
    );
    expect(dayChipBackground({ event: 'discharge-time', daysAfter: 30, timeUnit: 'minutes' })).toBe(
      'hsl(140, 60%, 90%)'
    );
  });
});

import { describe, expect, it } from 'vitest';
import { compareDocumentFiledDates } from './document-filed-order';

describe('compareDocumentFiledDates', () => {
  it('orders by instant, so dates written with different offsets still sort chronologically', () => {
    // 01:00 at UTC-05:00 is 06:00 UTC: later, though its text sorts first.
    expect(compareDocumentFiledDates('2026-05-01T01:00:00-05:00', '2026-05-01T03:00:00Z')).toBe(1);
    expect(compareDocumentFiledDates('2026-05-01T03:00:00Z', '2026-05-01T01:00:00-05:00')).toBe(-1);
  });

  it('puts a missing or unparseable date after every real one, and treats them as equal to each other', () => {
    expect(compareDocumentFiledDates(undefined, '2026-05-01')).toBe(1);
    expect(compareDocumentFiledDates('2026-05-01', 'not a date')).toBe(-1);
    expect(compareDocumentFiledDates(undefined, 'not a date')).toBe(0);
  });

  it('keeps equal dates in their given order under a stable sort', () => {
    const dated = [
      { id: 'b', date: '2026-05-01T00:00:00Z' },
      { id: 'a', date: '2026-05-01T00:00:00.000Z' },
    ];
    expect([...dated].sort((x, y) => compareDocumentFiledDates(x.date, y.date)).map((d) => d.id)).toEqual(['b', 'a']);
  });
});

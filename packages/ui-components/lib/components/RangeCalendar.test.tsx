import { fireEvent, render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { describe, expect, it, vi } from 'vitest';
import { RangeCalendar } from './RangeCalendar';

const JULY_10 = DateTime.fromISO('2026-07-10');
const dayTestId = (isoDate: string): string => `day-${isoDate}`;
const iso = (calls: DateTime[][]): (string | null)[][] => calls.map((call) => call.map((date) => date.toISODate()));

const renderCalendar = (
  props: Partial<React.ComponentProps<typeof RangeCalendar>> = {}
): { onComplete: ReturnType<typeof vi.fn>; onStart: ReturnType<typeof vi.fn> } => {
  const onComplete = vi.fn();
  const onStart = vi.fn();
  render(
    <RangeCalendar
      value={[JULY_10, JULY_10]}
      rangeMode
      onComplete={onComplete}
      onStart={onStart}
      dayTestId={dayTestId}
      {...props}
    />
  );
  return { onComplete, onStart };
};

const clickDay = (isoDate: string): void => {
  fireEvent.click(screen.getByTestId(dayTestId(isoDate)));
};

describe('RangeCalendar', () => {
  it('reports a single day at once outside range mode', () => {
    const { onComplete, onStart } = renderCalendar({ rangeMode: false });

    clickDay('2026-07-15');

    expect(iso(onComplete.mock.calls)).toEqual([['2026-07-15', '2026-07-15']]);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('stages the first click as the start and completes the range on the second', () => {
    const { onComplete, onStart } = renderCalendar();

    clickDay('2026-07-13');
    expect(iso(onStart.mock.calls)).toEqual([['2026-07-13']]);
    expect(onComplete).not.toHaveBeenCalled();

    clickDay('2026-07-17');
    expect(iso(onComplete.mock.calls)).toEqual([['2026-07-13', '2026-07-17']]);
  });

  it('starts over from a second click that falls before the start', () => {
    const { onComplete, onStart } = renderCalendar();

    clickDay('2026-07-13');
    clickDay('2026-07-08');

    expect(onComplete).not.toHaveBeenCalled();
    expect(iso(onStart.mock.calls)).toEqual([['2026-07-13'], ['2026-07-08']]);
  });

  it('starts a new range after one is complete, when the calendar stays open', () => {
    const { onComplete, onStart } = renderCalendar();

    clickDay('2026-07-13');
    clickDay('2026-07-17');
    clickDay('2026-07-20');

    expect(iso(onComplete.mock.calls)).toEqual([['2026-07-13', '2026-07-17']]);
    expect(iso(onStart.mock.calls)).toEqual([['2026-07-13'], ['2026-07-20']]);
  });

  it('highlights the days between the two ends of the committed range', () => {
    renderCalendar({ value: [JULY_10, DateTime.fromISO('2026-07-12')] });

    const band = (isoDate: string): string | undefined =>
      screen.getByTestId(dayTestId(isoDate)).parentElement?.dataset.band;
    expect(['2026-07-09', '2026-07-10', '2026-07-11', '2026-07-12', '2026-07-13'].map(band)).toEqual([
      undefined,
      'range',
      'range',
      'range',
      undefined,
    ]);
  });
});

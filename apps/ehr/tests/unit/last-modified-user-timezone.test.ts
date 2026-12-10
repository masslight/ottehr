import { Settings } from 'luxon';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ActivityLogData,
  ActivityName,
  formatActivityDateTime,
  formatLastModified,
} from '../../src/helpers/activityLogsUtils';

const nameChangedAt = (iso: string, visitTimezone: string): ActivityLogData => ({
  activityName: ActivityName.nameChange,
  activityDateTimeISO: iso,
  activityDateTime: formatActivityDateTime(iso, visitTimezone),
  activityBy: 'Demo Admin',
});

describe('last modified time', () => {
  const { defaultZone, defaultLocale } = Settings;

  beforeEach(() => {
    Settings.defaultLocale = 'en-US';
  });

  afterEach(() => {
    Settings.defaultZone = defaultZone;
    Settings.defaultLocale = defaultLocale;
  });

  it('is shown in the user timezone rather than the visit location one', () => {
    Settings.defaultZone = 'Europe/Minsk';
    expect(formatLastModified(nameChangedAt('2026-12-07T12:36:00Z', 'America/Chicago'))).toBe(
      '12/07/2026 3:36 PM GMT+3 by Demo Admin'
    );
  });

  it('takes the date from the same timezone as the time', () => {
    Settings.defaultZone = 'UTC';
    expect(formatActivityDateTime('2026-12-08T03:30:00Z', 'America/Chicago')).toBe('12/07/2026 9:30 PM CST');
  });

  it('is empty without a change', () => {
    expect(formatLastModified(undefined)).toBeUndefined();
  });
});

import { SLOT_UNAVAILABLE_ERROR } from 'utils/lib/types/errors';
import { describe, expect, it } from 'vitest';
import { lengthRefusalWarning } from '../../src/features/provider-schedule/addVisit/lengthRefusalWarning';

describe('lengthRefusalWarning', () => {
  it('warns when a lengthened visit is refused as unavailable', () => {
    expect(lengthRefusalWarning(SLOT_UNAVAILABLE_ERROR, 60, 30)).toBe(
      "At 60 min, this visit runs into another visit or past the provider's hours."
    );
  });

  it('leaves other refusals and unchanged lengths to the usual error', () => {
    expect(lengthRefusalWarning({ code: 4000, message: 'x' }, 60, 30)).toBeUndefined();
    expect(lengthRefusalWarning(SLOT_UNAVAILABLE_ERROR, 30, 30)).toBeUndefined();
    expect(lengthRefusalWarning(SLOT_UNAVAILABLE_ERROR, 20, 30)).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import {
  asEraClaimStatusCode,
  ERA_CLAIM_STATUS_CODE,
  isDashed542Ndc,
  normalizeNdcTo11Digits,
  toDashed542Ndc,
} from './billing.constants';

describe('asEraClaimStatusCode', () => {
  it('returns known CLP02 codes unchanged', () => {
    for (const code of Object.values(ERA_CLAIM_STATUS_CODE)) {
      expect(asEraClaimStatusCode(code)).toBe(code);
    }
  });

  it("returns '' for a non-conformant code", () => {
    expect(asEraClaimStatusCode('99')).toBe('');
  });

  it("returns '' for an absent value", () => {
    expect(asEraClaimStatusCode(undefined)).toBe('');
    expect(asEraClaimStatusCode('')).toBe('');
  });
});

describe('normalizeNdcTo11Digits', () => {
  it.each([
    ['0409-4888-02', '00409-4888-02'], // 4-4-2
    ['00409-488-02', '00409-0488-02'], // 5-3-2
    ['00409-4888-2', '00409-4888-02'], // 5-4-1
  ])('pads the dashed 10-digit NDC %s to %s', (ndc, expected) => {
    expect(normalizeNdcTo11Digits(ndc)).toBe(expected);
  });

  it.each(['00409-4888-02', '00409488802', '0409488802', '409-4888-02', '0409-488-02', '00409-4888-002', 'abc', ''])(
    'returns %s unchanged',
    (ndc) => {
      expect(normalizeNdcTo11Digits(ndc)).toBe(ndc);
    }
  );
});

describe('isDashed542Ndc', () => {
  it('accepts an NDC in XXXXX-XXXX-XX format', () => {
    expect(isDashed542Ndc('00409-4888-02')).toBe(true);
  });

  it.each(['4', '00409488802', '0409488802', '0409-4888-02', '00409-488-02', '00409-4888-2', '00409-4888-022', ''])(
    'rejects "%s"',
    (ndc) => {
      expect(isDashed542Ndc(ndc)).toBe(false);
    }
  );
});

describe('toDashed542Ndc', () => {
  it.each([
    ['00409-4888-02', '00409-4888-02'],
    ['00409488802', '00409-4888-02'],
    ['0409-4888-02', '00409-4888-02'],
    ['00409-488-02', '00409-0488-02'],
    ['00409-4888-2', '00409-4888-02'],
  ])('converts %s to %s', (ndc, expected) => {
    expect(toDashed542Ndc(ndc)).toBe(expected);
  });

  it.each(['4', '0409488802', '0040-94888-02', 'abc', ''])('leaves "%s" unchanged', (ndc) => {
    expect(toDashed542Ndc(ndc)).toBe(ndc);
  });
});

import { describe, expect, it } from 'vitest';
import { getCopayAndRemainingDeductible } from '../fhir/billing';
import { EligibilityConfigSchema } from '../types/api/eligibility-config/eligibility-config.types';
import { CopayBenefit } from '../types/data/telemed/eligibility.types';
import {
  DEFAULT_ELIGIBILITY_CONFIG,
  getBenefitServiceTypeLabel,
  parseEligibilityConfigOrDefault,
  selectShortListBenefits,
} from './eligibility-config';

const copay = (code: string, amountInUSD: number, inNetwork = true): CopayBenefit => ({
  code,
  description: `Service ${code}`,
  amountInUSD,
  percentage: 0,
  coverageCode: 'B',
  coverageDescription: 'Co-Payment',
  periodCode: '27',
  periodDescription: 'Visit',
  levelCode: 'IND',
  levelDescription: 'Individual',
  inNetwork,
});

describe('EligibilityConfigSchema', () => {
  it('accepts up to three known codes with a primary among them', () => {
    expect(EligibilityConfigSchema.safeParse({ shortListCodes: ['UC', '98', '96'], primaryCode: '98' }).success).toBe(
      true
    );
  });

  it.each([
    ['no codes', { shortListCodes: [], primaryCode: 'UC' }],
    ['more than three codes', { shortListCodes: ['UC', '98', '96', '33'], primaryCode: 'UC' }],
    ['an unknown code', { shortListCodes: ['UC', 'NOPE'], primaryCode: 'UC' }],
    ['a duplicated code', { shortListCodes: ['UC', 'UC'], primaryCode: 'UC' }],
    ['a primary outside the list', { shortListCodes: ['UC'], primaryCode: '98' }],
    ['no primary', { shortListCodes: ['UC'] }],
  ])('rejects %s', (_, config) => {
    expect(EligibilityConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe('parseEligibilityConfigOrDefault', () => {
  it('returns the default when nothing was saved', () => {
    expect(parseEligibilityConfigOrDefault(undefined)).toEqual({ shortListCodes: ['UC'], primaryCode: 'UC' });
  });

  it('returns the stored config', () => {
    const stored = { shortListCodes: ['98', 'UC'], primaryCode: 'UC' };
    expect(parseEligibilityConfigOrDefault(JSON.stringify(stored))).toEqual(stored);
  });

  it.each([['not json'], [JSON.stringify({ shortListCodes: ['UC'], primaryCode: '98' })]])(
    'falls back to the default for an unusable stored value %s',
    (raw) => {
      expect(parseEligibilityConfigOrDefault(raw)).toEqual(DEFAULT_ELIGIBILITY_CONFIG);
    }
  );
});

describe('selectShortListBenefits', () => {
  it('keeps only configured service types, primary first and the rest in config order', () => {
    const benefits = [copay('96', 1), copay('UC', 2), copay('33', 3), copay('98', 4), copay('UC', 5, false)];

    const selected = selectShortListBenefits(benefits, { shortListCodes: ['UC', '96', '98'], primaryCode: '98' });

    expect(selected.map(({ code, amountInUSD }) => [code, amountInUSD])).toEqual([
      ['98', 4],
      ['UC', 2],
      ['UC', 5],
      ['96', 1],
    ]);
  });

  it('omits configured service types the payer did not return', () => {
    expect(selectShortListBenefits([copay('UC', 2)], { shortListCodes: ['UC', '98'], primaryCode: '98' })).toEqual([
      copay('UC', 2),
    ]);
  });
});

describe('getCopayAndRemainingDeductible', () => {
  const coverageCheck = { copay: [copay('UC', 35), copay('98', 15), copay('98', 50, false)] };

  it('takes the in-network copay of the given service type', () => {
    expect(getCopayAndRemainingDeductible(coverageCheck, '98').copayAmount?.amountInUSD).toBe(15);
    expect(getCopayAndRemainingDeductible(coverageCheck, 'UC').copayAmount?.amountInUSD).toBe(35);
  });

  it('has no copay when the payer did not return the service type or none is given', () => {
    expect(getCopayAndRemainingDeductible(coverageCheck, '96').copayAmount).toBeUndefined();
    expect(getCopayAndRemainingDeductible(coverageCheck, undefined).copayAmount).toBeUndefined();
  });
});

describe('getBenefitServiceTypeLabel', () => {
  it('names the service type by its code rather than the payer free text', () => {
    expect(getBenefitServiceTypeLabel({ code: 'UC', description: 'Copay' })).toBe('Urgent Care');
  });

  it('tells nursing home visits apart from skilled nursing facility visits', () => {
    expect(getBenefitServiceTypeLabel({ code: 'A1', description: 'Copay' })).toBe(
      'Professional (Physician) Visit - Nursing Home'
    );
    expect(getBenefitServiceTypeLabel({ code: 'A2', description: 'Copay' })).toBe(
      'Professional (Physician) Visit - Skilled Nursing Facility'
    );
  });

  it('keeps the payer description for a code missing from the reference list', () => {
    expect(getBenefitServiceTypeLabel({ code: 'ZZ', description: 'Payer specific' })).toBe('Payer specific');
  });
});

import { GetInsuranceCardSuggestionsResponse } from 'utils/lib/types/api/get-insurance-card-suggestions.types';
import { InsuranceCardExtractionFields } from 'utils/lib/types/data/documents';
import { describe, expect, it } from 'vitest';
import { mergeInsuranceCardSuggestions } from '../../src/helpers/mergeInsuranceCardSuggestions';

const emptyFields: InsuranceCardExtractionFields = {
  payer: null,
  memberFirstName: null,
  memberMiddleName: null,
  memberLastName: null,
  memberId: null,
  groupNumber: null,
  payerId: null,
  rxBin: null,
  rxPcn: null,
  rxGroup: null,
  insuranceType: null,
  effectiveDate: null,
};

const response = (fields: Partial<InsuranceCardExtractionFields>): GetInsuranceCardSuggestionsResponse => ({
  isInsuranceCard: true,
  readable: true,
  fields: { ...emptyFields, ...fields },
});

const notACard: GetInsuranceCardSuggestionsResponse = {
  isInsuranceCard: false,
  notACard: true,
  readable: null,
  fields: null,
};

describe('mergeInsuranceCardSuggestions', () => {
  it("fills the front's empty member ID from the back (TRICARE: benefits number is on the back only)", () => {
    const front = response({ payer: 'TRICARE', memberFirstName: 'MARIAH', memberLastName: 'AGUERO' });
    const back = response({ memberId: '98765432101', effectiveDate: '2025-01-01' });
    expect(mergeInsuranceCardSuggestions(front, back)?.fields).toMatchObject({
      payer: 'TRICARE',
      memberFirstName: 'MARIAH',
      memberLastName: 'AGUERO',
      memberId: '98765432101',
      effectiveDate: '2025-01-01',
    });
  });

  it('gives the front precedence for fields both faces have', () => {
    const front = response({ memberId: 'FRONT1', payer: 'Aetna' });
    const back = response({ memberId: 'BACK1', rxBin: '610014' });
    expect(mergeInsuranceCardSuggestions(front, back)?.fields).toMatchObject({
      memberId: 'FRONT1',
      payer: 'Aetna',
      rxBin: '610014',
    });
  });

  it('returns the only usable face, and ignores a notACard face', () => {
    const front = response({ memberId: 'W1' });
    expect(mergeInsuranceCardSuggestions(front, undefined)).toBe(front);
    expect(mergeInsuranceCardSuggestions(undefined, front)).toBe(front);
    expect(mergeInsuranceCardSuggestions(front, notACard)).toBe(front);
    expect(mergeInsuranceCardSuggestions(notACard, front)).toBe(front);
  });

  it('returns the notACard response (or undefined) when no face has usable fields', () => {
    expect(mergeInsuranceCardSuggestions(notACard, undefined)).toBe(notACard);
    expect(mergeInsuranceCardSuggestions(undefined, undefined)).toBeUndefined();
  });
});

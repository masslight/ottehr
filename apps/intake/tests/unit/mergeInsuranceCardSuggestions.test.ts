import { GetInsuranceCardSuggestionsResponse } from 'utils/lib/types/api/get-insurance-card-suggestions.types';
import { InsuranceCardExtractionFields } from 'utils/lib/types/data/documents';
import { describe, expect, it } from 'vitest';
import {
  addFaceToInsuranceCardSuggestions,
  mergeInsuranceCardSuggestions,
  removeFaceFromInsuranceCardSuggestions,
} from '../../src/helpers/mergeInsuranceCardSuggestions';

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

describe('addFaceToInsuranceCardSuggestions', () => {
  const front = response({ payer: 'TRICARE', memberFirstName: 'MARIAH', memberLastName: 'AGUERO' });
  const back = response({ memberId: '98765432101' });

  it('keeps the front when the back arrives later (and the other way round)', () => {
    const afterFront = addFaceToInsuranceCardSuggestions(undefined, 'front', front);
    expect(afterFront.fields).toMatchObject({ memberFirstName: 'MARIAH', memberId: null });

    const afterBack = addFaceToInsuranceCardSuggestions(afterFront, 'back', back);
    expect(afterBack.fields).toMatchObject({ payer: 'TRICARE', memberFirstName: 'MARIAH', memberId: '98765432101' });
    expect(afterBack.faces).toEqual({ front, back });

    const backFirst = addFaceToInsuranceCardSuggestions(
      addFaceToInsuranceCardSuggestions(undefined, 'back', back),
      'front',
      front
    );
    expect(backFirst.fields).toEqual(afterBack.fields);
  });

  it('replaces only the re-uploaded face', () => {
    const entry = addFaceToInsuranceCardSuggestions(
      addFaceToInsuranceCardSuggestions(undefined, 'front', front),
      'back',
      back
    );
    const newBack = response({ memberId: '11111111111' });
    const updated = addFaceToInsuranceCardSuggestions(entry, 'back', newBack);
    expect(updated.fields).toMatchObject({ memberFirstName: 'MARIAH', memberId: '11111111111' });
    expect(updated.faces.front).toBe(front);
  });

  it('falls back to the new response when neither face has usable fields', () => {
    const entry = addFaceToInsuranceCardSuggestions(undefined, 'back', notACard);
    expect(entry.notACard).toBe(true);
    expect(entry.fields).toBeNull();
  });
});

describe('removeFaceFromInsuranceCardSuggestions', () => {
  const front = response({ payer: 'TRICARE', memberFirstName: 'MARIAH' });
  const back = response({ memberId: '98765432101' });
  const both = addFaceToInsuranceCardSuggestions(
    addFaceToInsuranceCardSuggestions(undefined, 'front', front),
    'back',
    back
  );

  it("drops the removed face's fields and keeps the other face", () => {
    const afterBackRemoved = removeFaceFromInsuranceCardSuggestions(both, 'back');
    expect(afterBackRemoved?.fields).toMatchObject({ payer: 'TRICARE', memberFirstName: 'MARIAH', memberId: null });
    expect(afterBackRemoved?.faces).toEqual({ front });

    // a front without a member ID uploaded afterwards must not pick up the removed back's ID
    const newFront = response({ payer: 'TRICARE', memberFirstName: 'MARIAH' });
    expect(addFaceToInsuranceCardSuggestions(afterBackRemoved, 'front', newFront).fields?.memberId).toBeNull();
  });

  it('leaves an empty no-suggestions entry (not undefined) when the last face is removed', () => {
    const afterFront = removeFaceFromInsuranceCardSuggestions(both, 'front');
    const empty = removeFaceFromInsuranceCardSuggestions(afterFront, 'back');
    expect(empty).toMatchObject({ notACard: true, fields: null, faces: {} });
  });

  it('is a no-op without an existing entry', () => {
    expect(removeFaceFromInsuranceCardSuggestions(undefined, 'back')).toBeUndefined();
  });
});

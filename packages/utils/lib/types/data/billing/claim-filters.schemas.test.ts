import { describe, expect, it } from 'vitest';
import {
  ExportBillingClaimsInputV2Schema,
  isClaimSearchV2Body,
  SearchBillingClaimsInputSchema,
  SearchBillingClaimsInputV2Schema,
} from './billing.schemas';
import {
  CLAIM_PICK_ONLY_FILTER_FIELDS,
  CLAIM_SINGLE_VALUED_FILTER_FIELDS,
  claimFilterApplication,
  ClaimFilterConditionSchema,
  isClaimComparisonCondition,
  isClaimDateCondition,
  isClaimSelectionCondition,
} from './claim-filters.schemas';

describe('ClaimFilterConditionSchema', () => {
  it('accepts each kind of condition', () => {
    const conditions = [
      { field: 'tag', op: 'allOf', values: [{ label: 'urgent' }, { id: 'on-hold', label: 'On hold' }] },
      { field: 'allowed', op: 'gte', value: 100 },
      { field: 'drugQuantity', op: 'ne', value: 0.5 },
      { field: 'serviceDate', op: 'on', date: '2026-07-19' },
      { field: 'createdDate', op: 'between', from: '2026-07-01', to: '2026-07-31' },
      { field: 'createdDate', op: 'between', to: '2026-07-31' },
    ];
    conditions.forEach((condition) => expect(ClaimFilterConditionSchema.safeParse(condition).success).toBe(true));
  });

  it('refuses a condition whose selector does not fit its field', () => {
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'billed', op: 'anyOf', values: [{ label: '1' }] }).success
    ).toBe(false);
    expect(ClaimFilterConditionSchema.safeParse({ field: 'payer', op: 'gte', value: 1 }).success).toBe(false);
    expect(ClaimFilterConditionSchema.safeParse({ field: 'serviceDate', op: 'gt', date: '2026-01-01' }).success).toBe(
      false
    );
  });

  it('refuses a selection without values and a date condition without its dates', () => {
    expect(ClaimFilterConditionSchema.safeParse({ field: 'tag', op: 'anyOf', values: [] }).success).toBe(false);
    expect(ClaimFilterConditionSchema.safeParse({ field: 'serviceDate', op: 'before' }).success).toBe(false);
    expect(ClaimFilterConditionSchema.safeParse({ field: 'serviceDate', op: 'between' }).success).toBe(false);
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'serviceDate', op: 'on', from: '2026-01-01', date: '2026-01-02' })
        .success
    ).toBe(false);
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'serviceDate', op: 'between', date: '2026-01-01' }).success
    ).toBe(false);
  });

  it('refuses dates that are not ISO dates or real calendar days', () => {
    const ok = (condition: object): boolean => ClaimFilterConditionSchema.safeParse(condition).success;
    ['2026-13-45', '2026-02-30', '20260701', '2026-W27', 'yesterday'].forEach((date) => {
      expect(ok({ field: 'serviceDate', op: 'on', date })).toBe(false);
      expect(ok({ field: 'createdDate', op: 'between', from: date })).toBe(false);
      expect(ok({ field: 'createdDate', op: 'between', to: date })).toBe(false);
    });
    expect(ok({ field: 'createdDate', op: 'after', date: '2026-07-01T10:00:00Z' })).toBe(true);
  });

  it('refuses a "between" whose from is after its to', () => {
    expect(
      ClaimFilterConditionSchema.safeParse({
        field: 'serviceDate',
        op: 'between',
        from: '2026-08-01',
        to: '2026-07-01',
      }).success
    ).toBe(false);
    expect(
      ClaimFilterConditionSchema.safeParse({
        field: 'serviceDate',
        op: 'between',
        from: '2026-07-01',
        to: '2026-07-01',
      }).success
    ).toBe(true);
  });

  it('refuses codes that normalize to nothing', () => {
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'ndcCode', op: 'anyOf', values: [{ label: 'abc' }] }).success
    ).toBe(false);
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'diagnosisCode', op: 'anyOf', values: [{ label: '.' }] }).success
    ).toBe(false);
    expect(
      ClaimFilterConditionSchema.safeParse({ field: 'ndcCode', op: 'anyOf', values: [{ label: '12345-6789-01' }] })
        .success
    ).toBe(true);
  });

  it('refuses typed patient names where the search cannot apply them', () => {
    const typed = { label: 'Smith' };
    const picked = { id: 'p1', label: 'Jane Smith' };
    const ok = (op: string, values: object[]): boolean =>
      ClaimFilterConditionSchema.safeParse({ field: 'patient', op, values }).success;
    expect(ok('noneOf', [typed])).toBe(false);
    expect(ok('anyOf', [typed, picked])).toBe(false);
    expect(ok('anyOf', [typed])).toBe(true);
    expect(ok('noneOf', [picked])).toBe(true);
  });

  it('refuses "includes all of" on a field a claim has one value for', () => {
    CLAIM_SINGLE_VALUED_FILTER_FIELDS.forEach((field) => {
      const values = [{ id: 'a', label: 'A' }];
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'allOf', values }).success).toBe(false);
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'anyOf', values }).success).toBe(true);
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'noneOf', values }).success).toBe(true);
    });
    ['tag', 'status', 'cptCode', 'diagnosisCode', 'modifier', 'ndcCode', 'orderingProvider'].forEach((field) =>
      expect(
        ClaimFilterConditionSchema.safeParse({ field, op: 'allOf', values: [{ id: '1', label: '1' }] }).success
      ).toBe(true)
    );
  });

  it('refuses typed values where they must be chosen from the list', () => {
    CLAIM_PICK_ONLY_FILTER_FIELDS.forEach((field) =>
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'anyOf', values: [{ label: 'Smith' }] }).success).toBe(
        false
      )
    );
    [
      'patient',
      'responsibleParty',
      'renderingProvider',
      'billingProvider',
      'facility',
      'orderingProvider',
      'tag',
      'cptCode',
      'diagnosisCode',
    ].forEach((field) =>
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'anyOf', values: [{ label: 'Smith' }] }).success).toBe(
        true
      )
    );
  });

  it('tells the kinds apart by field', () => {
    const [selection, comparison, date] = [
      { field: 'payer', op: 'anyOf', values: [{ id: 'P1', label: 'Payer' }] },
      { field: 'claimBalance', op: 'lt', value: 0 },
      { field: 'createdDate', op: 'after', date: '2026-01-01' },
    ].map((condition) => ClaimFilterConditionSchema.parse(condition));
    expect([isClaimSelectionCondition(selection), isClaimComparisonCondition(selection)]).toEqual([true, false]);
    expect([isClaimComparisonCondition(comparison), isClaimDateCondition(comparison)]).toEqual([true, false]);
    expect([isClaimDateCondition(date), isClaimSelectionCondition(date)]).toEqual([true, false]);
  });
});

describe('claim search V2', () => {
  it('takes the conditions as one filters list', () => {
    const parsed = SearchBillingClaimsInputV2Schema.parse({
      searchText: 'Smith',
      filters: [{ field: 'billed', op: 'gt', value: 50 }],
      sort: { field: 'billed', direction: 'desc' },
      pageSize: 25,
    });
    expect(parsed.filters).toEqual([{ field: 'billed', op: 'gt', value: 50 }]);
    expect(SearchBillingClaimsInputV2Schema.safeParse({ filters: [] }).success).toBe(true);
    // A patient filter with a typed name replaces V1's patientNameOnly.
    expect(SearchBillingClaimsInputV2Schema.safeParse({ filters: [], patientNameOnly: true }).success).toBe(false);
  });

  it('refuses V1 flat filters in a V2 body rather than dropping them', () => {
    const mixed = { filters: [], tag: ['urgent'] };
    expect(SearchBillingClaimsInputV2Schema.safeParse(mixed).success).toBe(false);
    expect(ExportBillingClaimsInputV2Schema.safeParse({ ...mixed, columns: ['patientName'] }).success).toBe(false);
    expect(ExportBillingClaimsInputV2Schema.safeParse({ filters: [], columns: ['patientName'] }).success).toBe(true);
  });

  it('is told apart from V1 by carrying filters', () => {
    expect(isClaimSearchV2Body({ filters: [] })).toBe(true);
    expect(isClaimSearchV2Body({ tag: ['urgent'] })).toBe(false);
    expect(isClaimSearchV2Body(undefined)).toBe(false);
    // V1 has no filters field, so a V1 parse would silently drop one: route by isClaimSearchV2Body.
    expect(SearchBillingClaimsInputSchema.parse({ filters: [{ field: 'billed', op: 'gt', value: 1 }] })).toEqual({});
  });
});

describe('claimFilterApplication', () => {
  it('reports filters FHIR searches outright', () => {
    expect(claimFilterApplication({ field: 'tag', op: 'noneOf' })).toBe('search');
    expect(claimFilterApplication({ field: 'createdDate', op: 'between' })).toBe('search');
    expect(claimFilterApplication({ field: 'payer', op: 'anyOf' })).toBe('search');
    expect(claimFilterApplication({ field: 'patient', op: 'anyOf' })).toBe('search');
    expect(claimFilterApplication({ field: 'facility', op: 'anyOf' })).toBe('search');
  });

  it('reports billing and rendering provider inclusion as narrowed: merged searches, scanned', () => {
    expect(claimFilterApplication({ field: 'billingProvider', op: 'anyOf' })).toBe('narrowed');
    expect(claimFilterApplication({ field: 'renderingProvider', op: 'anyOf' })).toBe('narrowed');
  });

  it('reports exclusions on references and fields FHIR cannot search as in memory', () => {
    expect(claimFilterApplication({ field: 'payer', op: 'noneOf' })).toBe('memory');
    expect(claimFilterApplication({ field: 'facility', op: 'noneOf' })).toBe('memory');
    expect(claimFilterApplication({ field: 'serviceDate', op: 'on' })).toBe('memory');
    expect(claimFilterApplication({ field: 'cptCode', op: 'anyOf' })).toBe('memory');
    expect(claimFilterApplication({ field: 'claimBalance', op: 'gt' })).toBe('memory');
  });
});

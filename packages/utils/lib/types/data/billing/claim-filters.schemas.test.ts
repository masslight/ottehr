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
  legacyClaimSearchParamsToConditions,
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

  it('refuses "includes all of" on a field a claim has one value for', () => {
    CLAIM_SINGLE_VALUED_FILTER_FIELDS.forEach((field) => {
      const values = [{ id: 'a', label: 'A' }];
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'allOf', values }).success).toBe(false);
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'anyOf', values }).success).toBe(true);
      expect(ClaimFilterConditionSchema.safeParse({ field, op: 'noneOf', values }).success).toBe(true);
    });
    ['tag', 'status', 'cptCode', 'diagnosisCode', 'modifier', 'ndcCode', 'orderingProvider'].forEach((field) =>
      expect(
        ClaimFilterConditionSchema.safeParse({ field, op: 'allOf', values: [{ id: 'a', label: 'A' }] }).success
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

describe('legacyClaimSearchParamsToConditions', () => {
  it('translates every flat filter into the condition it stands for', () => {
    expect(
      legacyClaimSearchParamsToConditions({
        type: ['professional'],
        arStage: ['none', 'patient-ar'],
        status: ['submitted'],
        tag: ['a', 'b'],
        tagMatch: 'all',
        excludeTag: ['x'],
        planType: ['12'],
        createdFrom: '2026-01-01',
        serviceDateTo: '2026-02-01',
        payerId: ['P1'],
        nonInsurancePayerId: ['nio-1'],
        service: ['Urgent Care'],
        patientId: ['pt-1'],
        cptCode: ['99213'],
        modifier: ['25'],
        placeOfService: ['11'],
      })
    ).toEqual([
      { field: 'claimType', op: 'anyOf', values: [{ id: 'professional', label: 'professional' }] },
      {
        field: 'arStage',
        op: 'anyOf',
        values: [
          { id: 'none', label: 'none' },
          { id: 'patient-ar', label: 'patient-ar' },
        ],
      },
      { field: 'status', op: 'anyOf', values: [{ id: 'submitted', label: 'submitted' }] },
      {
        field: 'tag',
        op: 'allOf',
        values: [
          { id: 'a', label: 'a' },
          { id: 'b', label: 'b' },
        ],
      },
      { field: 'tag', op: 'noneOf', values: [{ id: 'x', label: 'x' }] },
      { field: 'insuranceType', op: 'anyOf', values: [{ id: '12', label: '12' }] },
      { field: 'createdDate', op: 'between', from: '2026-01-01' },
      { field: 'serviceDate', op: 'between', to: '2026-02-01' },
      { field: 'payer', op: 'anyOf', values: [{ id: 'P1', label: 'P1' }] },
      { field: 'nonInsuranceOrg', op: 'anyOf', values: [{ id: 'nio-1', label: 'nio-1' }] },
      { field: 'service', op: 'anyOf', values: [{ id: 'Urgent Care', label: 'Urgent Care' }] },
      { field: 'patient', op: 'anyOf', values: [{ id: 'pt-1', label: 'pt-1' }] },
      { field: 'cptCode', op: 'anyOf', values: [{ id: '99213', label: '99213' }] },
      { field: 'modifier', op: 'anyOf', values: [{ id: '25', label: '25' }] },
      { field: 'placeOfService', op: 'anyOf', values: [{ id: '11', label: '11' }] },
    ]);
  });

  it('matches any tag unless told every one must match, and skips empty filters', () => {
    expect(legacyClaimSearchParamsToConditions({ tag: ['a'] })).toEqual([
      { field: 'tag', op: 'anyOf', values: [{ id: 'a', label: 'a' }] },
    ]);
    expect(legacyClaimSearchParamsToConditions({ tag: [], status: [], createdFrom: undefined })).toEqual([]);
  });

  it('produces conditions the schema accepts', () => {
    legacyClaimSearchParamsToConditions({
      createdFrom: '2026-01-01',
      createdTo: '2026-01-31',
      tag: ['a', 'b'],
      tagMatch: 'all',
      arStage: ['none'],
      payerId: ['P1'],
      patientId: ['pt-1'],
      nonInsurancePayerId: ['nio-1'],
    }).forEach((condition) => expect(ClaimFilterConditionSchema.safeParse(condition).success).toBe(true));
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

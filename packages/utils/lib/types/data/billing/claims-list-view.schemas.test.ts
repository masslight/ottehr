import { describe, expect, it } from 'vitest';
import { ClaimFilterCondition } from './claim-filters.schemas';
import {
  ClaimsListFilters,
  claimsListFiltersToSearchInput,
  ClaimsListLayoutSchema,
  isClaimsListFiltersV2,
  isSameClaimsListView,
  SavedClaimsListFiltersSchema,
  SavedClaimsListViewConfig,
  shownClaimsListColumnIds,
  toClaimsListFiltersV2,
} from './claims-list-view.schemas';
import { WorkQueueSchema } from './work-queue.schemas';

describe('claimsListFiltersToSearchInput', () => {
  it('turns the chosen options into the ids the claim search filters by, dropping empty filters', () => {
    expect(
      claimsListFiltersToSearchInput({
        searchText: '',
        arStage: ['insurance-payer'],
        status: [],
        payers: [{ id: 'p-1', name: 'Medicaid', payerId: 'MC' }],
        nonInsuranceOrgs: [{ id: 'nio-1', name: 'FedEx' }],
        patients: [{ id: 'pt-1', name: 'Jones, Alex' }],
        serviceDateFrom: '2026-01-01',
      })
    ).toEqual({
      arStage: ['insurance-payer'],
      payerId: ['MC'],
      nonInsurancePayerId: ['nio-1'],
      patientId: ['pt-1'],
      serviceDateFrom: '2026-01-01',
    });
  });
});

describe('isSameClaimsListView', () => {
  it('ignores empty values and key order', () => {
    expect(
      isSameClaimsListView(
        { filters: { status: ['submitted'], arStage: [], searchText: '' }, layout: { columnOrder: [] } },
        { filters: { status: ['submitted'] }, layout: {} }
      )
    ).toBe(true);
  });

  it('notices a changed sort', () => {
    expect(
      isSameClaimsListView(
        { filters: {}, layout: { sort: { field: 'billed', direction: 'asc' } } },
        { filters: {}, layout: { sort: { field: 'billed', direction: 'desc' } } }
      )
    ).toBe(false);
  });

  it('notices a column shown or hidden', () => {
    expect(
      isSameClaimsListView(
        { filters: {}, layout: { columnVisibility: { payerId: false } } },
        { filters: {}, layout: {} }
      )
    ).toBe(false);
  });

  it("ignores a column choice that matches the column's default", () => {
    expect(
      isSameClaimsListView(
        { filters: {}, layout: { columnVisibility: { payerId: true, claimId: false } } },
        { filters: {}, layout: {} }
      )
    ).toBe(true);
  });
});

describe('ClaimsListLayoutSchema', () => {
  it('still reads a layout naming a column that has since been removed', () => {
    expect(ClaimsListLayoutSchema.parse({ columnVisibility: { retiredColumn: true, payerId: false } })).toEqual({
      columnVisibility: { retiredColumn: true, payerId: false },
    });
  });
});

describe('shownClaimsListColumnIds', () => {
  it('lists the shown columns in the order the layout shows them', () => {
    const ids = shownClaimsListColumnIds({
      columnOrder: ['billed', 'patientName'],
      columnVisibility: { claimId: true, payerId: false, retiredColumn: true },
    });
    expect(ids.slice(0, 4)).toEqual(['billed', 'patientName', 'claimId', 'serviceDate']);
    expect(ids).not.toContain('payerId');
    expect(ids).not.toContain('memberId');
  });

  it('shows the default columns in their default order without a layout', () => {
    const ids = shownClaimsListColumnIds({});
    expect(ids[0]).toBe('patientName');
    expect(ids).toContain('payerId');
    expect(ids).not.toContain('claimId');
  });
});

describe('claimsListFiltersToSearchInput: tags', () => {
  it('passes included and excluded tags, and the all-tags match', () => {
    expect(claimsListFiltersToSearchInput({ tag: ['a', 'b'], tagMatch: 'all', excludeTag: ['x'] })).toEqual({
      tag: ['a', 'b'],
      tagMatch: 'all',
      excludeTag: ['x'],
    });
  });

  it('drops the match when there are no included tags', () => {
    expect(claimsListFiltersToSearchInput({ tag: [], tagMatch: 'all', excludeTag: ['x'] })).toEqual({
      excludeTag: ['x'],
    });
  });

  it("treats a missing match and 'any' as the same view", () => {
    expect(
      isSameClaimsListView(
        { filters: { tag: ['a'], tagMatch: 'any' }, layout: {} },
        { filters: { tag: ['a'] }, layout: {} }
      )
    ).toBe(true);
  });
});

describe('claimsListFiltersToSearchInput: service lines', () => {
  it('passes the CPT code, modifier and place of service filters', () => {
    expect(
      claimsListFiltersToSearchInput({ cptCode: ['99213'], modifier: ['25', 'QW'], placeOfService: ['11'] })
    ).toEqual({ cptCode: ['99213'], modifier: ['25', 'QW'], placeOfService: ['11'] });
  });

  it('leaves out empty service line filters', () => {
    expect(claimsListFiltersToSearchInput({ cptCode: [], modifier: [], placeOfService: [] })).toEqual({});
    expect(isSameClaimsListView({ filters: { cptCode: [] }, layout: {} }, { filters: {}, layout: {} })).toBe(true);
  });
});

describe('claimsListFiltersToSearchInput: plan type', () => {
  it('passes the chosen plan types and drops an empty choice', () => {
    expect(claimsListFiltersToSearchInput({ planType: ['12', 'MC'] })).toEqual({ planType: ['12', 'MC'] });
    expect(claimsListFiltersToSearchInput({ planType: [] })).toEqual({});
  });
});

describe('V2 view filters', () => {
  const v2 = {
    searchText: 'Smith',
    filters: [{ field: 'allowed' as const, op: 'gte' as const, value: 100 }],
  };

  it('searches with the V2 claim search', () => {
    expect(claimsListFiltersToSearchInput(v2)).toEqual(v2);
    expect(claimsListFiltersToSearchInput({ searchText: '  ', filters: [] })).toEqual({ filters: [] });
  });

  it('is kept as either shape, told apart by filters', () => {
    const v1 = SavedClaimsListFiltersSchema.parse({ status: ['submitted'] });
    const parsedV2 = SavedClaimsListFiltersSchema.parse(v2);
    expect(isClaimsListFiltersV2(v1)).toBe(false);
    expect(isClaimsListFiltersV2(parsedV2)).toBe(true);
    expect(parsedV2).toEqual(v2);
    // An empty view stays V1, as a queue saved with no filters always has been.
    expect(isClaimsListFiltersV2(SavedClaimsListFiltersSchema.parse({}))).toBe(false);
  });

  it('refuses a V2 view carrying V1 fields rather than dropping either half', () => {
    expect(SavedClaimsListFiltersSchema.safeParse({ ...v2, status: ['submitted'] }).success).toBe(false);
    expect(WorkQueueSchema.safeParse({ id: 'q', name: 'Q', filters: { ...v2, payers: [] }, layout: {} }).success).toBe(
      false
    );
  });

  it('is the same view as the V1 filters it came from', () => {
    const v1: ClaimsListFilters = { searchText: 'Smith ', status: ['submitted'], createdTo: '2026-01-31' };
    expect(isSameClaimsListView({ filters: v1, layout: {} }, { filters: toClaimsListFiltersV2(v1), layout: {} })).toBe(
      true
    );
    expect(isSameClaimsListView({ filters: v1, layout: {} }, { filters: { filters: [] }, layout: {} })).toBe(false);
  });

  it('is the same view whatever the order of its conditions and values, or their labels', () => {
    const status = (...values: [string, string][]): ClaimFilterCondition => ({
      field: 'status',
      op: 'anyOf',
      values: values.map(([id, label]) => ({ id, label })),
    });
    const view = (...filters: ClaimFilterCondition[]): SavedClaimsListViewConfig => ({
      filters: { filters },
      layout: {},
    });
    const billed: ClaimFilterCondition = { field: 'billed', op: 'gte', value: 100 };

    expect(
      isSameClaimsListView(
        view(billed, status(['a', 'a'], ['b', 'b'])),
        view(status(['b', 'Status B'], ['a', 'Status A']), billed)
      )
    ).toBe(true);
    expect(isSameClaimsListView(view(billed), view({ ...billed, op: 'gt' }))).toBe(false);
    expect(isSameClaimsListView(view(billed), view({ ...billed, value: 101 }))).toBe(false);
    expect(
      isSameClaimsListView(
        view({ field: 'serviceDate', op: 'between', from: '2026-01-01' }),
        view({ field: 'serviceDate', op: 'between', to: '2026-01-01' })
      )
    ).toBe(false);
  });
});

describe('toClaimsListFiltersV2', () => {
  it('turns every V1 filter into its condition, keeping the kept names as labels', () => {
    expect(
      toClaimsListFiltersV2({
        searchText: ' Smith ',
        arStage: ['patient-ar'],
        status: ['submitted'],
        tag: ['a', 'b'],
        tagMatch: 'all',
        excludeTag: ['x'],
        type: ['professional'],
        planType: ['12'],
        service: ['Urgent Care'],
        cptCode: ['99213'],
        modifier: ['25'],
        placeOfService: ['11'],
        createdFrom: '2026-01-01',
        serviceDateFrom: '2026-02-01',
        serviceDateTo: '2026-02-28',
        payers: [{ id: 'org-1', name: 'Medicaid', payerId: 'MC' }],
        nonInsuranceOrgs: [{ id: 'nio-1', name: 'FedEx' }],
        patients: [{ id: 'pt-1', name: '' }],
      })
    ).toEqual({
      searchText: 'Smith',
      filters: [
        { field: 'arStage', op: 'anyOf', values: [{ id: 'patient-ar', label: 'patient-ar' }] },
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
        { field: 'claimType', op: 'anyOf', values: [{ id: 'professional', label: 'professional' }] },
        { field: 'insuranceType', op: 'anyOf', values: [{ id: '12', label: '12' }] },
        { field: 'service', op: 'anyOf', values: [{ id: 'Urgent Care', label: 'Urgent Care' }] },
        { field: 'cptCode', op: 'anyOf', values: [{ id: '99213', label: '99213' }] },
        { field: 'modifier', op: 'anyOf', values: [{ id: '25', label: '25' }] },
        { field: 'placeOfService', op: 'anyOf', values: [{ id: '11', label: '11' }] },
        { field: 'createdDate', op: 'between', from: '2026-01-01' },
        { field: 'serviceDate', op: 'between', from: '2026-02-01', to: '2026-02-28' },
        // The payer is searched by its payer id, and shown by name.
        { field: 'payer', op: 'anyOf', values: [{ id: 'MC', label: 'Medicaid' }] },
        { field: 'nonInsuranceOrg', op: 'anyOf', values: [{ id: 'nio-1', label: 'FedEx' }] },
        // A patient kept without a name falls back to its id.
        { field: 'patient', op: 'anyOf', values: [{ id: 'pt-1', label: 'pt-1' }] },
      ],
    });
  });

  it('leaves a V2 view as it is, apart from a blank search text', () => {
    const filters = [{ field: 'billed' as const, op: 'gte' as const, value: 100 }];
    expect(toClaimsListFiltersV2({ searchText: ' ', filters })).toEqual({ filters });
  });

  it('turns an empty view into V2 with no filters', () => {
    expect(toClaimsListFiltersV2({ tag: [], tagMatch: 'all' })).toEqual({ filters: [] });
  });

  it('produces a view the kept shape accepts', () => {
    const converted = toClaimsListFiltersV2({ status: ['submitted'], payers: [{ id: 'o', name: 'A', payerId: 'P' }] });
    expect(SavedClaimsListFiltersSchema.parse(converted)).toEqual(converted);
  });
});

import { describe, expect, it } from 'vitest';
import {
  CLAIMS_LIST_COLUMN_GROUPS,
  CLAIMS_LIST_COLUMN_IDS,
  CLAIMS_LIST_COLUMNS,
  CLAIMS_LIST_COLUMNS_BY_ID,
  isClaimsListColumnVisible,
  isSortFieldShown,
  normalizeClaimsListColumnVisibility,
  orderClaimsListColumns,
} from './claims-list-columns';

describe('claims list columns', () => {
  it('names every column once, each in a group the column dialog shows', () => {
    expect(new Set(CLAIMS_LIST_COLUMN_IDS).size).toBe(CLAIMS_LIST_COLUMN_IDS.length);
    const groupIds = CLAIMS_LIST_COLUMN_GROUPS.map((group) => group.id);
    expect(CLAIMS_LIST_COLUMNS.every((column) => groupIds.includes(column.group))).toBe(true);
    expect(groupIds.every((id) => CLAIMS_LIST_COLUMNS.some((column) => column.group === id))).toBe(true);
  });

  it('has a column for every claim status field', () => {
    expect(CLAIMS_LIST_COLUMNS_BY_ID.arStage).toMatchObject({ label: 'AR Stage', group: 'status' });
    expect(CLAIMS_LIST_COLUMNS_BY_ID.nonInsurancePaidStatus).toMatchObject({ group: 'status' });
  });
});

describe('isClaimsListColumnVisible', () => {
  it("falls back to the column's default when the layout doesn't choose", () => {
    expect(isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID.billed, undefined)).toBe(true);
    expect(isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID.claimId, {})).toBe(false);
  });

  it("follows the layout's choice", () => {
    expect(isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID.billed, { billed: false })).toBe(false);
    expect(isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID.claimId, { claimId: true })).toBe(true);
  });

  it('always shows the patient name', () => {
    expect(isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID.patientName, { patientName: false })).toBe(true);
  });
});

describe('normalizeClaimsListColumnVisibility', () => {
  it('keeps only choices that differ from the default, in column order', () => {
    const normalized = normalizeClaimsListColumnVisibility({
      tags: true,
      billed: true,
      payerId: false,
      claimId: true,
    });
    expect(normalized).toEqual({ claimId: true, payerId: false, tags: true });
    expect(Object.keys(normalized)).toEqual(['claimId', 'payerId', 'tags']);
  });

  it('drops columns that no longer exist, and the patient name, which a layout cannot hide', () => {
    expect(normalizeClaimsListColumnVisibility({ retiredColumn: true, patientName: false })).toEqual({});
  });

  it('ignores a choice that is not true or false', () => {
    expect(
      normalizeClaimsListColumnVisibility({ claimId: 'false', payerId: 0 } as unknown as Record<string, boolean>)
    ).toEqual({});
  });

  it('treats no choice as an empty one', () => {
    expect(normalizeClaimsListColumnVisibility(undefined)).toEqual({});
  });
});

describe('orderClaimsListColumns', () => {
  it('puts the ordered columns first and the rest in their default order', () => {
    const ids = orderClaimsListColumns(['billed', 'retiredColumn', 'patientName']).map((column) => column.id);
    expect(ids.slice(0, 4)).toEqual(['billed', 'patientName', 'claimId', 'patientDob']);
    expect(ids).toHaveLength(CLAIMS_LIST_COLUMNS.length);
  });

  it('keeps the default order without a column order', () => {
    expect(orderClaimsListColumns(undefined).map((column) => column.id)).toEqual(CLAIMS_LIST_COLUMN_IDS);
  });
});

describe('isSortFieldShown', () => {
  it('keeps a sort on a shown column', () => {
    expect(isSortFieldShown('billed', {})).toBe(true);
  });

  it('drops a sort on a hidden column, or on a field that is no column', () => {
    expect(isSortFieldShown('billed', { billed: false })).toBe(false);
    expect(isSortFieldShown('retiredColumn', {})).toBe(false);
  });
});

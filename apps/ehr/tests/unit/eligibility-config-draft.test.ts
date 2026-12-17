import { describe, expect, it } from 'vitest';
import {
  buildPreviewBenefits,
  draftToConfig,
  isDraftDirty,
  setPrimaryCode,
  toggleShortListCode,
} from '../../src/features/admin/eligibility-config/eligibilityConfigDraft';

describe('toggleShortListCode', () => {
  it('makes the first selected service type primary', () => {
    expect(toggleShortListCode({ shortListCodes: [], primaryCode: undefined }, '98')).toEqual({
      shortListCodes: ['98'],
      primaryCode: '98',
    });
  });

  it('keeps the primary when another service type is added', () => {
    expect(toggleShortListCode({ shortListCodes: ['UC'], primaryCode: 'UC' }, '98')).toEqual({
      shortListCodes: ['UC', '98'],
      primaryCode: 'UC',
    });
  });

  it('does not add a fourth service type', () => {
    const full = { shortListCodes: ['UC', '98', '96'], primaryCode: 'UC' };
    expect(toggleShortListCode(full, '33')).toBe(full);
  });

  it('moves the primary to a remaining service type when the primary is removed', () => {
    expect(toggleShortListCode({ shortListCodes: ['UC', '98'], primaryCode: 'UC' }, 'UC')).toEqual({
      shortListCodes: ['98'],
      primaryCode: '98',
    });
  });

  it('hands the primary to the first remaining service type as the table lists them', () => {
    expect(toggleShortListCode({ shortListCodes: ['UC', '1', '98'], primaryCode: '98' }, '98')).toEqual({
      shortListCodes: ['UC', '1'],
      primaryCode: '1',
    });
  });

  it('leaves no primary when the last service type is removed', () => {
    expect(toggleShortListCode({ shortListCodes: ['UC'], primaryCode: 'UC' }, 'UC')).toEqual({
      shortListCodes: [],
      primaryCode: undefined,
    });
  });
});

describe('setPrimaryCode', () => {
  it('only accepts a selected service type', () => {
    const draft = { shortListCodes: ['UC', '98'], primaryCode: 'UC' };
    expect(setPrimaryCode(draft, '98').primaryCode).toBe('98');
    expect(setPrimaryCode(draft, '96')).toBe(draft);
  });
});

describe('draftToConfig', () => {
  it('stores the selection in reference-table order', () => {
    expect(draftToConfig({ shortListCodes: ['UC', '98', '1'], primaryCode: 'UC' })).toEqual({
      shortListCodes: ['1', '98', 'UC'],
      primaryCode: 'UC',
    });
  });

  it('has nothing to save without a primary', () => {
    expect(draftToConfig({ shortListCodes: [], primaryCode: undefined })).toBeUndefined();
  });
});

describe('isDraftDirty', () => {
  const saved = { shortListCodes: ['98', 'UC'], primaryCode: 'UC' };

  it('ignores selection order', () => {
    expect(isDraftDirty({ shortListCodes: ['UC', '98'], primaryCode: 'UC' }, saved)).toBe(false);
  });

  it.each([
    ['primary changed', { shortListCodes: ['98', 'UC'], primaryCode: '98' }],
    ['service type added', { shortListCodes: ['98', 'UC', '96'], primaryCode: 'UC' }],
    ['service type removed', { shortListCodes: ['UC'], primaryCode: 'UC' }],
  ])('detects %s', (_, draft) => {
    expect(isDraftDirty(draft, saved)).toBe(true);
  });
});

describe('buildPreviewBenefits', () => {
  it('lists the primary first in and out of network', () => {
    const preview = buildPreviewBenefits({ shortListCodes: ['UC', '98'], primaryCode: '98' });
    expect(preview.map(({ description, inNetwork }) => [description, inNetwork])).toEqual([
      ['Professional (Physician) Visit - Office', true],
      ['Professional (Physician) Visit - Office', false],
      ['Urgent Care', true],
      ['Urgent Care', false],
    ]);
  });
});

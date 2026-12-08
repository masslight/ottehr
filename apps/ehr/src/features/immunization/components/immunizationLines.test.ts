import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { EMPTY_ADMINISTRATION_DETAILS, ImmunizationFormValues, immunizationOrderRequest } from './immunizationForm';
import {
  draftFromLines,
  emptyImmunizationLine,
  immunizationLineFrom,
  linesFromDraft,
  orderButtonLabel,
} from './immunizationLines';

const PROVIDER = { id: 'prov-1', name: 'Dr. Test' };
const MMR: ImmunizationFormValues = {
  details: { medication: { id: '03', name: 'MMR' }, dose: '0.5', units: 'ml', orderedProvider: PROVIDER },
  administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS, lot: 'L1' },
};
const DTAP: ImmunizationFormValues = {
  details: { medication: { id: '20', name: 'DTaP' }, dose: '1', units: 'ml', orderedProvider: PROVIDER },
  administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS },
};

describe('emptyImmunizationLine', () => {
  it('is an empty form with a key of its own', () => {
    const first = emptyImmunizationLine();
    const second = emptyImmunizationLine(PROVIDER);

    expect(first.details.medication).toBeUndefined();
    expect(first.administrationDetails).toEqual(EMPTY_ADMINISTRATION_DETAILS);
    expect(first.administrationDetails).not.toBe(EMPTY_ADMINISTRATION_DETAILS);
    expect(second.details.orderedProvider).toEqual(PROVIDER);
    expect(second.key).not.toBe(first.key);
  });
});

describe('immunizationLineFrom', () => {
  it('copies the saved values under a new key, with every administration blank present', () => {
    const line = immunizationLineFrom({ details: MMR.details, administrationDetails: { lot: 'L1' } });

    expect(line.details).toEqual(MMR.details);
    expect(line.details).not.toBe(MMR.details);
    expect(line.administrationDetails).toEqual({ ...EMPTY_ADMINISTRATION_DETAILS, lot: 'L1' });
    expect(immunizationLineFrom({ details: {} }).key).not.toBe(line.key);
  });

  it("keeps the line's key out of the order request", () => {
    const request = immunizationOrderRequest(immunizationLineFrom(MMR), 'enc-1');

    expect(request).toEqual({
      encounterId: 'enc-1',
      orderId: undefined,
      details: MMR.details,
      administrationDetails: { lot: 'L1' },
    });
  });
});

describe('orderButtonLabel', () => {
  it('counts the immunizations once there are several', () => {
    expect(orderButtonLabel([MMR])).toBe('Order Immunization');
    expect(orderButtonLabel([MMR, DTAP])).toBe('Order 2 Immunizations');
    expect(orderButtonLabel([MMR, DTAP, MMR])).toBe('Order 3 Immunizations');
  });
});

describe('linesFromDraft', () => {
  it('reads every line of a draft', () => {
    const lines = linesFromDraft({
      lines: [
        { details: MMR.details, administrationDetails: MMR.administrationDetails },
        { details: DTAP.details, administrationDetails: DTAP.administrationDetails },
      ],
      hasNavigatedAway: true,
    });

    expect(lines.map((line) => line.details.medication?.name)).toEqual(['MMR', 'DTaP']);
    expect(new Set(lines.map((line) => line.key)).size).toBe(2);
  });

  it('reads a draft saved before the page took several immunizations as its one line', () => {
    const lines = linesFromDraft({ ...MMR.details, administrationDetails: { lot: 'L1' }, hasNavigatedAway: true });

    expect(lines).toHaveLength(1);
    expect(lines[0].details).toEqual(MMR.details);
    expect(lines[0].details).not.toHaveProperty('hasNavigatedAway');
    expect(lines[0].administrationDetails).toEqual({ ...EMPTY_ADMINISTRATION_DETAILS, lot: 'L1' });
  });

  it('reads the one-order shape with only an administration detail entered', () => {
    expect(linesFromDraft({ administrationDetails: { lot: 'L1' } })).toMatchObject([
      { details: {}, administrationDetails: { lot: 'L1' } },
    ]);
  });

  it('has no lines for a draft with nothing entered', () => {
    expect(linesFromDraft({})).toEqual([]);
    expect(linesFromDraft({ hasNavigatedAway: true })).toEqual([]);
    expect(linesFromDraft({ dose: undefined })).toEqual([]);
    expect(linesFromDraft({ lines: [] })).toEqual([]);
  });

  it('prefers the lines when a draft has both shapes', () => {
    const lines = linesFromDraft({ dose: '9', lines: [{ details: DTAP.details, administrationDetails: {} }] });

    expect(lines.map((line) => line.details.dose)).toEqual(['1']);
  });
});

describe('draftFromLines', () => {
  it('keeps the values of every line, without the key', () => {
    const draft = draftFromLines([immunizationLineFrom(MMR), immunizationLineFrom(DTAP)], {});

    expect(draft).toEqual({
      lines: [
        { details: MMR.details, administrationDetails: MMR.administrationDetails },
        { details: DTAP.details, administrationDetails: DTAP.administrationDetails },
      ],
    });
  });

  it('keeps no date that is still being typed: the blank comes back empty', () => {
    const typing: ImmunizationFormValues = {
      ...MMR,
      administrationDetails: { ...MMR.administrationDetails, expDate: '2027-01-31' },
      unfinishedDates: { expDate: DateTime.invalid('still typing') },
    };

    const [line] = draftFromLines([typing], {}).lines ?? [];

    expect(line.administrationDetails.expDate).toBe('');
    expect(line).not.toHaveProperty('unfinishedDates');
  });

  it('clears the top-level details of a draft saved in the one-order shape, and nothing else', () => {
    const draft = draftFromLines([MMR], {
      dose: '0.5',
      medication: { id: '03', name: 'MMR' },
      administrationDetails: { lot: 'L1' },
      hasNavigatedAway: true,
    });

    expect(Object.keys(draft).sort()).toEqual(['administrationDetails', 'dose', 'lines', 'medication']);
    expect(draft.dose).toBeUndefined();
    expect(draft.medication).toBeUndefined();
    expect(draft.administrationDetails).toBeUndefined();
    expect(draft.lines).toHaveLength(1);
  });

  it('round-trips through linesFromDraft', () => {
    const lines = linesFromDraft(draftFromLines([MMR, DTAP], { dose: '9' }));

    expect(lines.map(({ key: _key, ...values }) => values)).toEqual([
      { details: MMR.details, administrationDetails: MMR.administrationDetails },
      { details: DTAP.details, administrationDetails: DTAP.administrationDetails },
    ]);
  });
});

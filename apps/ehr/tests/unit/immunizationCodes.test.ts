import { DateTime } from 'luxon';
import { ImmunizationCptCode } from 'utils/lib/types/data/immunization/types';
import { isThrough18 } from 'utils/lib/types/data/immunization/vfc';
import { describe, expect, it } from 'vitest';
import {
  applyCptSuggestions,
  cvxComponentCount,
  formatImmunizationCptCode,
  suggestCptCodes,
} from '../../src/features/immunization/components/immunizationCodes';
import {
  applyImmunizationQuickPick,
  emptyImmunizationForm,
  ImmunizationFormValues,
} from '../../src/features/immunization/components/immunizationForm';

const NASAL = '46713006';
const ORAL = '26643006';
const INTRAMUSCULAR = '78421000';

// The order holds a vaccine of the list by its CVX code.
const line = (
  cvx: string,
  route = INTRAMUSCULAR,
  extra: Partial<ImmunizationFormValues> = {}
): ImmunizationFormValues => {
  const base = emptyImmunizationForm();
  return {
    ...base,
    details: { ...base.details, medication: { id: cvx, name: `CVX ${cvx}` }, route },
    ...extra,
  };
};

const text = (codes: ImmunizationCptCode[] | undefined): string =>
  (codes ?? []).map((cpt) => (cpt.billableUnits ? `${cpt.code}×${cpt.billableUnits}` : cpt.code)).join(' ');

const all = (answer: boolean) => () => answer;

describe('cvxComponentCount', () => {
  it('counts the distinct CDSi antigens of each combination vaccine', () => {
    expect(cvxComponentCount('120')).toBe(5); // Pentacel
    expect(cvxComponentCount('110')).toBe(5); // Pediarix
    expect(cvxComponentCount('146')).toBe(6); // Vaxelis
    expect(cvxComponentCount('130')).toBe(4); // Kinrix / Quadracel
    expect(cvxComponentCount('94')).toBe(4); // ProQuad
    expect(cvxComponentCount('03')).toBe(3); // MMR
    expect(cvxComponentCount('115')).toBe(3); // Tdap
    expect(cvxComponentCount('113')).toBe(2); // Td
    expect(cvxComponentCount('216')).toBe(1); // Prevnar 20
    expect(cvxComponentCount('08')).toBe(1); // Hep B
  });

  it('is 1 for an unknown or missing CVX', () => {
    expect(cvxComponentCount('99999')).toBe(1);
    expect(cvxComponentCount(undefined)).toBe(1);
  });
});

describe('isThrough18', () => {
  const today = DateTime.fromISO('2026-11-11');
  it('is true until the 19th birthday', () => {
    expect(isThrough18('2007-11-12', today)).toBe(true);
    expect(isThrough18('2007-11-11', today)).toBe(false);
    expect(isThrough18('2026-09-11', today)).toBe(true);
    expect(isThrough18(undefined, today)).toBe(false);
  });
});

describe('formatImmunizationCptCode', () => {
  it('adds the count only when it is more than one', () => {
    expect(formatImmunizationCptCode({ code: '90461', display: '', billableUnits: 4 })).toBe('90461 ×4');
    expect(formatImmunizationCptCode({ code: '90460', display: '', billableUnits: 1 })).toBe('90460');
    expect(formatImmunizationCptCode({ code: '90471', display: '' })).toBe('90471');
  });
});

describe('suggestCptCodes', () => {
  // Maya, 2 months: Pediarix, ActHIB and Prevnar 20 (the lines a multi-vaccine page would pass).
  const maya = [line('110'), line('48'), line('216')];

  it("counseled 2-month set: 90460 ×3 and 90461 ×4 (Pediarix's four extra components)", () => {
    const codes = suggestCptCodes(maya, { pediatric: true, counseledFor: all(true) });
    expect(codes.map(text)).toEqual(['90460 90461×4', '90460', '90460']);
  });

  it('none counseled: 90471 then 90472 for each other injection', () => {
    const codes = suggestCptCodes(maya, { pediatric: true, counseledFor: all(false) });
    expect(codes.map(text)).toEqual(['90471', '90472', '90472']);
  });

  it('per vaccine: only the not-counseled ones take 9047x', () => {
    const codes = suggestCptCodes(maya, { pediatric: true, counseledFor: (index) => index !== 1 });
    expect(codes.map(text)).toEqual(['90460 90461×4', '90471', '90460']);
  });

  it("a quick pick's 90471 is the visit's first: the suggested lines take 90472", () => {
    const quickPicked = applyImmunizationQuickPick(
      line('140'),
      { name: 'Flu', cptCodes: [{ code: '90471', display: 'admin' }] },
      false
    );
    const codes = suggestCptCodes([line('115'), quickPicked, line('216')], {
      pediatric: false,
      counseledFor: all(true),
    });
    expect(codes.map(text)).toEqual(['90472', '', '90472']);
    expect(codes[1]).toBeUndefined();
  });

  it("a 90471 or 90473 on another order of the visit is the visit's first: a later order screen takes 90472", () => {
    // flu ordered at 10 am took 90471; Hep A ordered later the same visit is an additional vaccine
    const later = [line('83'), line('216')];
    const input = { pediatric: false, counseledFor: all(true) };
    expect(suggestCptCodes(later, { ...input, visitCptCodes: ['90471'] }).map(text)).toEqual(['90472', '90472']);
    expect(suggestCptCodes([line('111', NASAL)], { ...input, visitCptCodes: ['90473'] }).map(text)).toEqual(['90474']);
    // a counseled 90460 on the visit is not a first-vaccine code; neither is a product code
    expect(suggestCptCodes(later, { ...input, visitCptCodes: ['90460', '90707'] }).map(text)).toEqual([
      '90471',
      '90472',
    ]);
  });

  it('one order on the page: the visit decides whether it is the first vaccine', () => {
    const input = { pediatric: false, counseledFor: all(true) };
    expect(suggestCptCodes([line('115')], input).map(text)).toEqual(['90471']);
    expect(suggestCptCodes([line('115')], { ...input, visitCptCodes: ['90471', '90715'] }).map(text)).toEqual([
      '90472',
    ]);
  });

  it('an RSV monoclonal antibody takes 96380 / 96381, never a vaccine admin code, and is not the first vaccine', () => {
    const rsv = [line('306'), line('216')];
    expect(suggestCptCodes(rsv, { pediatric: true, counseledFor: all(true) }).map(text)).toEqual(['96380', '90460']);
    expect(suggestCptCodes(rsv, { pediatric: true, counseledFor: all(false) }).map(text)).toEqual(['96381', '90471']);
    expect(
      suggestCptCodes([line('332'), line('307')], {
        pediatric: true,
        counseledFor: all(false),
      }).map(text)
    ).toEqual(['96381', '96381']);
  });

  it('nasal or oral takes 90473, then 90474', () => {
    expect(text(suggestCptCodes([line('111', NASAL)], { pediatric: false, counseledFor: all(true) })[0])).toBe('90473');
    const codes = suggestCptCodes([line('111', NASAL), line('116', ORAL), line('113')], {
      pediatric: true,
      counseledFor: all(false),
    });
    expect(codes.map(text)).toEqual(['90473', '90474', '90472']);
  });

  it('an adult gets 9047x even when counseled', () => {
    const codes = suggestCptCodes([line('115'), line('140')], {
      pediatric: false,
      counseledFor: all(true),
    });
    expect(codes.map(text)).toEqual(['90471', '90472']);
  });

  it('never suggests a product code', () => {
    const codes = suggestCptCodes([line('115'), line('03')], { pediatric: true, counseledFor: all(true) });
    expect(
      codes.flatMap((list) => list ?? []).every((cpt) => ['90460', '90461', '90471', '90472'].includes(cpt.code))
    ).toBe(true);
  });

  it("never changes a person's codes, codes saved without an origin, or a line without a vaccine", () => {
    const manual = line('110', INTRAMUSCULAR, { cptOrigin: 'manual' });
    const saved = line('110', INTRAMUSCULAR, {
      administrationDetails: {
        ...emptyImmunizationForm().administrationDetails,
        cptCodes: [{ code: '90715', display: '' }],
      },
    });
    const empty = emptyImmunizationForm();
    const codes = suggestCptCodes([manual, saved, empty, line('216')], {
      pediatric: true,
      counseledFor: all(true),
    });
    expect(codes).toEqual([undefined, undefined, undefined, expect.anything()]);
  });
});

describe('applyCptSuggestions', () => {
  it('marks the codes suggested, reports the changed lines, and keeps the lines when nothing changes', () => {
    const lines = [line('110'), line('216')];
    const first = applyCptSuggestions(lines, { pediatric: true, counseledFor: all(true) });
    expect(first.changed).toEqual([0, 1]);
    expect(first.lines.every((next) => next.cptOrigin === 'suggested')).toBe(true);
    const again = applyCptSuggestions(first.lines, { pediatric: true, counseledFor: all(true) });
    expect(again.lines).toBe(first.lines);
    expect(again.changed).toEqual([]);
    const no = applyCptSuggestions(first.lines, { pediatric: true, counseledFor: all(false) });
    expect(no.changed).toEqual([0, 1]);
    expect(no.lines.map((next) => text(next.administrationDetails.cptCodes))).toEqual(['90471', '90472']);
  });

  it('follows a change of vaccine or route on a suggested line', () => {
    const [suggested] = applyCptSuggestions([line('115')], { pediatric: false, counseledFor: all(true) }).lines;
    const nasal = {
      ...suggested,
      details: { ...suggested.details, medication: { id: '111', name: 'FluMist' }, route: NASAL },
    };
    const result = applyCptSuggestions([nasal], { pediatric: false, counseledFor: all(true) });
    expect(text(result.lines[0].administrationDetails.cptCodes)).toBe('90473');
  });

  it('drops its codes from a line whose vaccine was cleared', () => {
    const [suggested] = applyCptSuggestions([line('03')], { pediatric: false, counseledFor: all(true) }).lines;
    const cleared = { ...suggested, details: { ...suggested.details, medication: undefined } };
    const result = applyCptSuggestions([cleared], { pediatric: false, counseledFor: all(true) });
    expect(result.lines[0].administrationDetails.cptCodes).toEqual([]);
    expect(result.lines[0].cptOrigin).toBeUndefined();
  });

  it('a quick pick with codes marks them its own, and one without leaves the form to the suggestions', () => {
    const withCodes = applyImmunizationQuickPick(
      line('115'),
      {
        name: 'Tdap',
        cptCodes: [
          { code: '90471', display: 'admin' },
          { code: '90715', display: 'Tdap' },
        ],
      },
      true
    );
    expect(withCodes.cptOrigin).toBe('quickpick');
    expect(applyCptSuggestions([withCodes], { pediatric: false, counseledFor: all(true) }).lines[0]).toBe(withCodes);
    const withoutCodes = applyImmunizationQuickPick(
      line('115'),
      { name: 'Tdap', vaccine: { id: '115', name: 'Tdap' } },
      true
    );
    expect(withoutCodes.cptOrigin).toBeUndefined();
    const [suggested] = applyCptSuggestions([withoutCodes], { pediatric: false, counseledFor: all(true) }).lines;
    expect(text(suggested.administrationDetails.cptCodes)).toBe('90471');
  });
});

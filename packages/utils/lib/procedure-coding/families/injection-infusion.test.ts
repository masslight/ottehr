import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { suggestedCodes } from '../cpt';
import { detectProcedureFamily, suggestCode } from '../evaluate';
import { resolveFamilyFacts } from '../family-support';
import { formatStructuredFacts } from '../format';
import { RETIRED_PROCEDURE_TYPE_CODES } from '../procedure-names';
import { CodingField, readRows, ScalarCodingField, StructuredFacts, StructuredRow } from '../structured-fields';
import { injectionInfusionFamily } from './injection-infusion';

const IV_THERAPY = 'IV Therapy Or IV Catheter';
const CATHETER = { insertionTime: '15:45', insertionSite: 'Hand', insertionSide: 'Left', gauge: '22G' };
const push = (drug: string, extra: StructuredRow = {}): StructuredRow => ({ route: 'IV push', drug, ...extra });
const hydration = (start: string, stop: string, extra: StructuredRow = {}): StructuredRow => ({
  route: 'IV hydration',
  drug: 'Normal saline',
  start,
  stop,
  ...extra,
});

const topField = (key: string): CodingField => injectionInfusionFamily.fields.find((field) => field.key === key)!;
const rowField = (key: string): ScalarCodingField => {
  const rows = topField('administrations');
  if (rows.kind !== 'rows') throw new Error('administrations is not a repeating group');
  return rows.fields.find((field) => field.key === key)!;
};
const needed = (field: CodingField, facts: StructuredFacts, parent?: StructuredFacts): boolean =>
  typeof field.neededForCoding === 'function' ? field.neededForCoding(facts, parent) : field.neededForCoding === true;
/** The answers as the form holds them, hidden answers dropped. */
const resolved = (facts: StructuredFacts): StructuredFacts =>
  resolveFamilyFacts(injectionInfusionFamily, { procedureType: IV_THERAPY, structuredFacts: facts });
const rowsOf = (facts: StructuredFacts): StructuredRow[] => readRows(resolved(facts), 'administrations');
const evaluate = (facts: StructuredFacts, procedureType = IV_THERAPY): ReturnType<typeof suggestCode> =>
  suggestCode({ procedureType, structuredFacts: facts, context: { completeDay: true, otherProcedures: [] } });

describe('IV Therapy Or IV Catheter form', () => {
  it('lays the fields out as catheter insertion, administrations, then catheter removal', () => {
    const sections = injectionInfusionFamily.fields.flatMap((field) => field.section ?? []);
    expect(sections).toEqual(['Catheter insertion', 'Injection/infusion', 'Catheter removal']);
    expect(injectionInfusionFamily.capturesSite && injectionInfusionFamily.capturesSide).toBe(true);
  });

  it('offers each insertion site on either side as a row access site', () => {
    const site = rowField('site');
    expect(site.kind === 'select' && site.options).toEqual([
      'Antecubital (left)',
      'Antecubital (right)',
      'Hand (left)',
      'Hand (right)',
      'Wrist (left)',
      'Wrist (right)',
      'Forearm (left)',
      'Forearm (right)',
    ]);
  });

  it('labels a push time "Time given", needs it on every row, and asks for a stop only on timed rows', () => {
    const start = rowField('start');
    expect(start.labelFor?.(push('Ketorolac'))).toBe('Time given');
    expect(start.labelFor?.(hydration('10:00', '11:00'))).toBe('Start');
    expect(needed(start, push('Ketorolac'))).toBe(true);
    expect(needed(start, hydration('10:00', '11:00'))).toBe(true);
    expect(rowField('stop').visible?.(push('Ketorolac'))).toBe(false);
    expect(formatStructuredFacts({ administrations: [push('Ketorolac', { start: '15:50' })] }, IV_THERAPY)).toContain(
      'Administration 1: Route: IV push; Drug: Ketorolac; Time given: 15:50'
    );
  });

  it('asks for the primary reason only when more than one service could be billed', () => {
    // All hydration rows together are one service.
    const fluidsOnly = { ...CATHETER, administrations: [hydration('10:00', '10:40'), hydration('10:50', '11:40')] };
    expect(rowsOf(fluidsOnly).map((row) => row.primary)).toEqual([undefined, undefined]);
    expect(rowField('primary').visible?.(fluidsOnly.administrations[0], fluidsOnly)).toBe(false);

    const fluidsAndPush = { ...CATHETER, administrations: [hydration('10:00', '11:00'), push('Ondansetron')] };
    expect(rowField('primary').visible?.(fluidsAndPush.administrations[1], fluidsAndPush)).toBe(true);
    expect(needed(rowField('primary'), fluidsAndPush.administrations[1], fluidsAndPush)).toBe(true);

    const marked = { ...CATHETER, administrations: [hydration('10:00', '11:00', { primary: true }), push('Zofran')] };
    expect(needed(rowField('primary'), marked.administrations[1], marked)).toBe(false);
  });

  it('asks about a separate IV site only when the row is away from the initial service, then asks why', () => {
    const atInsertion = { ...CATHETER, administrations: [push('Ketorolac', { primary: true }), push('Zofran')] };
    expect(rowField('separateInitial').visible?.(atInsertion.administrations[1], atInsertion)).toBe(false);

    // No catheter site and no row marked primary: nothing to compare with, so not asked.
    const noSiteYet = {
      administrations: [push('Ketorolac', { site: 'Hand (left)' }), push('Zofran', { site: 'Hand (left)' })],
    };
    expect(rowField('separateInitial').visible?.(noSiteYet.administrations[1], noSiteYet)).toBe(false);

    const elsewhere = {
      ...CATHETER,
      administrations: [
        push('Ketorolac', { primary: true }),
        push('Zofran', { site: 'Forearm (right)', separateInitial: true }),
      ],
    };
    expect(rowField('separateInitial').visible?.(elsewhere.administrations[1], elsewhere)).toBe(true);
    expect(rowField('separateReason').visible?.(elsewhere.administrations[1], elsewhere)).toBe(true);
    expect(needed(rowField('separateReason'), elsewhere.administrations[1], elsewhere)).toBe(true);

    // The question follows the initial service: the row marked primary sets the site to compare with.
    const primaryElsewhere = {
      ...CATHETER,
      administrations: [push('Ketorolac'), push('Zofran', { site: 'Forearm (right)', primary: true })],
    };
    expect(rowField('separateInitial').visible?.(primaryElsewhere.administrations[0], primaryElsewhere)).toBe(true);
    expect(rowField('separateInitial').visible?.(primaryElsewhere.administrations[1], primaryElsewhere)).toBe(false);

    // Hydration is never billed as a separate initial service, so it is not asked there.
    const fluidsElsewhere = {
      ...CATHETER,
      administrations: [hydration('10:00', '11:00', { site: 'Forearm (right)' })],
    };
    expect(rowField('separateInitial').visible?.(fluidsElsewhere.administrations[0], fluidsElsewhere)).toBe(false);

    // A saved answer on a row back at the initial site no longer applies.
    const movedBack = {
      ...CATHETER,
      administrations: [
        push('Ketorolac', { primary: true }),
        push('Zofran', { separateInitial: true, separateReason: 'old' }),
      ],
    };
    expect(rowsOf(movedBack)[1]).toMatchObject({ separateInitial: undefined, separateReason: undefined });
  });

  it('puts the separate-site reason in the code justification and the note', () => {
    const facts = {
      ...CATHETER,
      administrations: [
        push('Ketorolac', { primary: true }),
        {
          route: 'IV infusion',
          drug: 'Ceftriaxone',
          site: 'Forearm (right)',
          start: '14:30',
          stop: '15:00',
          separateInitial: true,
          separateReason: 'Incompatible with the running line',
        },
      ],
    };
    const separate = suggestedCodes(evaluate(facts)).find((line) => line.code === '96365');
    expect(separate?.modifiers).toEqual(['59']);
    expect(separate?.justification).toContain('Separate IV site required: Incompatible with the running line.');
    expect(formatStructuredFacts(resolved(facts), IV_THERAPY)).toContain('Reason: Incompatible with the running line');
  });

  it('ignores a separate-site answer once the row is back at the insertion site', () => {
    const facts = {
      ...CATHETER,
      administrations: [
        push('Ketorolac', { primary: true }),
        {
          route: 'IV infusion',
          drug: 'Ceftriaxone',
          start: '14:30',
          stop: '15:00',
          separateInitial: true,
          separateReason: 'Incompatible with the running line',
        },
      ],
    };
    const lines = suggestedCodes(injectionInfusionFamily.suggest(facts, { procedureType: IV_THERAPY }));
    expect(lines.map((line) => line.code)).toEqual(['96374', '96367']);
    expect(lines.some((line) => line.modifiers?.includes('59'))).toBe(false);
    expect(suggestedCodes(evaluate(facts)).map((line) => line.code)).toEqual(['96374', '96367']);
  });

  it('needs the insertion site only while an IV row has no access site of its own', () => {
    const site = topField('insertionSite');
    expect(needed(site, { administrations: [push('Ketorolac')] })).toBe(true);
    expect(needed(site, { administrations: [push('Ketorolac', { site: 'Hand (right)' })] })).toBe(false);
    expect(needed(site, { administrations: [{ route: 'IM/SC', drug: 'Ceftriaxone' }] })).toBe(false);
    expect(needed(site, {})).toBe(false);
  });

  it('needs the insertion side whenever a row takes the catheter site, so a missing side never reads as a new site', () => {
    const side = topField('insertionSide');
    expect(needed(side, { insertionSite: 'Hand', administrations: [push('Ketorolac')] })).toBe(true);
    expect(needed(side, { administrations: [push('Ketorolac', { site: 'Hand (left)' })] })).toBe(false);
  });

  it('needs the catheter tip answer once removal is charted, as a reminder only', () => {
    const tip = topField('tipIntact');
    expect(needed(tip, CATHETER)).toBe(false);
    expect(needed(tip, { removalTime: '11:10' })).toBe(true);

    const messages = evaluate({ ...CATHETER, removalTime: '17:00' }).findings.map((finding) => finding.message);
    expect(messages).toContain('Record whether the catheter tip was intact.');
    expect(suggestedCodes(evaluate({ ...CATHETER, removalTime: '17:00' })).map((line) => line.code)).toEqual(['36000']);
  });

  it('codes the access alone with its payer note, and never codes a removal alone', () => {
    const startOnly = evaluate(CATHETER);
    expect(suggestedCodes(startOnly).map((line) => line.code)).toEqual(['36000']);
    expect(startOnly.payerNotes).toContain(
      'Medicare does not separately pay 36000. Access used for an infusion is included in that service.'
    );

    const removalOnly = evaluate({ removalTime: '11:10', tipIntact: true });
    expect(suggestedCodes(removalOnly)).toEqual([]);
    expect(removalOnly.findings.map((finding) => finding.message)).toContain(
      'IV catheter removal is not reported separately.'
    );
  });

  it('keeps the Intramuscular (IM) Medication Injection note as it was: no catheter sections', () => {
    for (const name of [
      'Intramuscular (IM) Medication Injection',
      'Injections & Infusions: Intramuscular (IM) Medication Injection',
    ]) {
      const family = detectProcedureFamily({ procedureType: name })!;
      expect(family.fields.map((field) => field.key)).toEqual(['administrations']);
      expect(family.capturesSide).toBeFalsy();
      const shot = { administrations: [{ route: 'IM/SC', drug: 'Ceftriaxone' }] };
      expect(suggestedCodes(evaluate(shot, name)).map((line) => line.code)).toEqual(['96372']);
      // Catheter answers left from switching the procedure type don't count here.
      const leftover = evaluate({ ...CATHETER, removalTime: '10:00', ...shot }, name);
      expect(suggestedCodes(leftover).map((line) => line.code)).toEqual(['96372']);
      expect(leftover.findings.map((finding) => finding.message)).not.toContain(
        'Record whether the catheter tip was intact.'
      );
      // No catheter site to fall back on: an IV row's own access site turns orange.
      const rows = family.fields[0];
      const site = rows.kind === 'rows' ? rows.fields.find((field) => field.key === 'site')! : undefined;
      expect(site && needed(site, push('Ketorolac'))).toBe(true);
    }
  });

  it('opens an old Placement note with no answers and still suggests 36000', () => {
    for (const name of [
      'Intravenous (IV) Catheter Placement',
      'Injections & Infusions: Intravenous (IV) Catheter Placement',
    ])
      expect(suggestedCodes(evaluate({}, name)).map((line) => line.code)).toEqual(['36000']);

    // The page's anesthesia answer is not an administration row.
    const withAnesthesia = suggestCode({
      procedureType: 'Intravenous (IV) Catheter Placement',
      structuredFacts: {},
      medicationUsed: 'Local',
      context: { completeDay: true, otherProcedures: [] },
    } as Parameters<typeof suggestCode>[0]);
    expect(suggestedCodes(withAnesthesia).map((line) => line.code)).toEqual(['36000']);
  });

  it('opens a new note with one empty administration row, so its blanks show', () => {
    expect(rowsOf({})).toHaveLength(1);
    expect(rowsOf({})[0].drug).toBeUndefined();
  });

  it('opens an old Removal note with its answers and still suggests no code', () => {
    const saved = { insertionTime: '10:05', gauge: '20G', attempts: 2, removalTime: '11:10', fluidStart: '10:10' };
    const result = evaluate(saved, 'Intravenous (IV) Catheter Removal');
    expect(suggestedCodes(result)).toEqual([]);
    expect(result.findings.map((finding) => finding.message)).toEqual([
      'IV catheter removal is not reported separately.',
      'Record whether the catheter tip was intact.',
    ]);
    // Answers the new form no longer asks for stay in the saved note.
    expect(formatStructuredFacts(saved, 'Intravenous (IV) Catheter Removal')).toContain('Fluid Start: 10:10');
    expect(formatStructuredFacts(saved, 'Intravenous (IV) Catheter Removal')).toContain('Insertion time: 10:05');
  });

  it('codes an old note whose IV access site was typed before the site became a pick list', () => {
    const saved = {
      administrations: [
        { route: 'IV hydration', drug: 'Normal saline', site: 'L hand', start: '10:00', stop: '11:00', primary: true },
        { route: 'IV push', drug: 'ondansetron', site: 'L hand', start: '10:05', primary: false },
      ],
    };
    const codes = suggestedCodes(evaluate(saved, 'IV Fluid Administration')).map((line) => line.code);
    expect(codes).toEqual(['96360', '96375']);
    // A blank site is still missing.
    const blank = { administrations: [{ route: 'IV push', drug: 'ondansetron', site: '  ', start: '10:05' }] };
    expect(suggestedCodes(evaluate(blank, 'IV Push Medication Administration'))).toEqual([]);
  });

  it('codes an old note marked for a separate site before the Reason blank existed', () => {
    // Develop saved distinctService on every row; the checkbox alone was the justification then.
    const saved = {
      administrations: [
        push('ketorolac', { site: 'Hand (left)', start: '10:00', primary: true, distinctService: false }),
        push('ondansetron', {
          site: 'Hand (right)',
          start: '10:05',
          primary: false,
          separateInitial: true,
          distinctService: false,
        }),
      ],
    };
    const codes = suggestedCodes(evaluate(saved, 'IV Push Medication Administration'));
    expect(codes.map((line) => [line.code, line.modifiers])).toEqual([
      ['96374', []],
      ['96374', ['59']],
    ]);
    expect(codes[1].justification).not.toContain('undefined');
    // A new note still needs the reason.
    const fresh = { administrations: saved.administrations.map(({ distinctService: _, ...row }) => row) };
    expect(suggestedCodes(evaluate(fresh, 'IV Push Medication Administration'))).toEqual([]);
  });

  it('fills the drug from an older push note saved before the sentence form', () => {
    const legacy = (procedureType: string): StructuredFacts =>
      resolveFamilyFacts(injectionInfusionFamily, { procedureType, medicationUsed: 'Ondansetron 4 mg' });
    expect(readRows(legacy('IV Push Medication Administration'), 'administrations')[0].drug).toBe('Ondansetron 4 mg');
    // On a catheter note it is the anesthetic.
    expect(readRows(legacy('Intravenous (IV) Catheter Placement'), 'administrations')[0].drug).toBeUndefined();
  });

  it('maps each retired IV procedure-type code to one still in the procedure-type list', () => {
    const list = readFileSync(join(__dirname, '../../../../../config/oystehr/procedure-type.json'), 'utf8');
    for (const [retired, current] of Object.entries(RETIRED_PROCEDURE_TYPE_CODES)) {
      expect(list).not.toContain(`"code": "${retired}"`);
      expect(list).toContain(`"code": "${current}"`);
    }
  });
});

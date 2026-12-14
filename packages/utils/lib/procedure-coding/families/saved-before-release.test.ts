import { describe, expect, it } from 'vitest';
import { suggestedCodes } from '../cpt';
import { detectProcedureFamily, suggestCode } from '../evaluate';
import { resolveFamilyFacts } from '../family-support';
import { StructuredFacts } from '../structured-fields';

const evaluate = (procedureType: string, structuredFacts: StructuredFacts): ReturnType<typeof suggestCode> =>
  suggestCode({ procedureType, structuredFacts, context: { completeDay: true, otherProcedures: [] } });

describe('notes saved on develop before this release', () => {
  it('keeps a saved unchecked "Separate IM/SC service from IV administration"', () => {
    const rows = (distinctService: boolean | undefined): StructuredFacts => ({
      administrations: [
        { route: 'IV push', drug: 'ondansetron', site: 'Hand (left)', primary: true, distinctService },
        { route: 'IM/SC', drug: 'ceftriaxone', primary: false, distinctService },
      ],
    });
    const saved = evaluate('Therapeutic Injections & IV Infusions', rows(false));
    expect(suggestedCodes(saved).map((line) => line.code)).toEqual(['96374']);
    expect(saved.findings.map((finding) => finding.message)).toContainEqual(
      expect.stringContaining('96372 is not suggested')
    );
    // A new note, and an old one with the box checked, follow the policy.
    for (const facts of [rows(undefined), rows(true)])
      expect(
        suggestedCodes(evaluate('Therapeutic Injections & IV Infusions', facts)).map((line) => [
          line.code,
          line.modifiers,
        ])
      ).toEqual([
        ['96374', []],
        ['96372', ['59']],
      ]);
  });

  it("keeps a finger strap note's saved finger count when it is saved again, without changing the code", () => {
    const input = {
      procedureType: 'Splint Application / Immobilization',
      structuredFacts: { device: 'strap', region: 'finger', side: 'left', count: 3 },
    };
    const family = detectProcedureFamily(input)!;
    expect(resolveFamilyFacts(family, input).count).toBe(3);
    expect(suggestedCodes(evaluate(input.procedureType, input.structuredFacts))).toMatchObject([
      { code: '29280', units: 1 },
    ]);
  });
});

/** Implements the cited rules using explicit form answers. Target code set: CPT 2026.
 * CMS NCCI 2026 Chapter III §E governs bundling. MAC A57482, Coding Information §1,
 * explicitly gives the 1–14 / 15+ lesion bands and one unit for either code.
 * https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleid=57482
 * https://www.cms.gov/files/document/03-chapter3-ncci-medicare-policy-manual-2026-final.pdf
 */
import { buildEvaluation, candidate, missing, MueAdjudication } from '../cpt';
import { LESION_DESTRUCTION_PTP_EDITS } from '../medicare-ptp';
import { CodeSuggestion, ProcedureFamilyModel } from '../model.types';
import { PROCEDURE_NAMES } from '../procedure-names';
import { CodingField, readNumber } from '../structured-fields';

const LESION_DESTRUCTION_CODES = {
  UpTo14BenignLesions: '17110',
  AtLeast15BenignLesions: '17111',
  FirstPremalignantLesion: '17000',
  AdditionalPremalignantLesion: '17003',
  AtLeast15PremalignantLesions: '17004',
  UpTo15SkinTags: '11200',
  AdditionalTenSkinTags: '11201',
} as const;

type LesionDestructionCode = (typeof LESION_DESTRUCTION_CODES)[keyof typeof LESION_DESTRUCTION_CODES];

const LESION_CATEGORY = {
  Benign: 'benign (excluding tags/vascular)',
  Premalignant: 'premalignant',
  Malignant: 'malignant',
  Vascular: 'vascular',
  Anogenital: 'anogenital',
  SkinTags: 'skin tags',
} as const;

// CPT benign-lesion code boundary; a larger count selects one 17111 service, not more units.
const MULTIPLE_BENIGN_LESIONS_MIN_COUNT = 15;
// CPT premalignant descriptors: 17000 first lesion, 17003 each of lesions 2 to 14, 17004 for 15 or more.
const MULTIPLE_PREMALIGNANT_LESIONS_MIN_COUNT = 15;
// CPT skin tag descriptors: 11200 up to 15 tags, 11201 each further 10 tags or part of 10.
const FIRST_SKIN_TAG_BAND = 15;
const ADDITIONAL_SKIN_TAG_BAND = 10;

const fields: readonly CodingField[] = [
  {
    key: 'category',
    neededForCoding: true,
    label: 'Lesion category',
    kind: 'select',
    options: Object.values(LESION_CATEGORY),
  },
  { key: 'count', neededForCoding: true, label: 'Lesion count', kind: 'number', defaultValue: 1, min: 0, step: 1 },
];

export const lesionDestructionFamily: ProcedureFamilyModel<LesionDestructionCode> = {
  codePairEdits: LESION_DESTRUCTION_PTP_EDITS,
  id: 'lesion-destruction',
  procedureNames: PROCEDURE_NAMES['lesion-destruction'],
  displayName: 'Lesion destruction',
  fields,
  codes: Object.values(LESION_DESTRUCTION_CODES),
  suggest: (facts) => {
    if (!facts.category) return missing('Lesion category');

    if (facts.category === LESION_CATEGORY.Vascular)
      return buildEvaluation({
        possible: {
          summary: 'Vascular lesions are coded by area.',
          candidates: [
            candidate('17106', 'Destruction of vascular lesions, under 10 sq cm', 'Area treated: under 10 sq cm'),
            candidate('17107', 'Destruction of vascular lesions, 10 to 50 sq cm', 'Area treated: 10 to 50 sq cm'),
            candidate('17108', 'Destruction of vascular lesions, over 50 sq cm', 'Area treated: over 50 sq cm'),
          ],
        },
      });

    if (facts.category === LESION_CATEGORY.Malignant)
      return buildEvaluation({
        possible: {
          summary:
            'Malignant lesions are coded by site and diameter: trunk, arms or legs 17260–17266, scalp, neck, hands, feet or genitalia 17270–17276, face, ears, eyelids, nose, lips or mucous membrane 17280–17286.',
          candidates: [],
        },
      });

    if (facts.category === LESION_CATEGORY.Anogenital)
      return buildEvaluation({
        possible: {
          summary:
            'Anogenital lesions are coded by site: anus 46900–46924, penis 54050–54065, vulva 56501 or 56515, vagina 57061 or 57065.',
          candidates: [],
        },
      });

    const count = readNumber(facts, 'count');

    if (!count || !Number.isInteger(count)) return missing('Lesion count');

    if (facts.category === LESION_CATEGORY.Premalignant) {
      const lines: CodeSuggestion[] =
        count < MULTIPLE_PREMALIGNANT_LESIONS_MIN_COUNT
          ? [
              {
                code: LESION_DESTRUCTION_CODES.FirstPremalignantLesion,
                display: 'Destruction of premalignant lesion, first',
                justification: `${count} premalignant lesions; the first lesion.`,
                units: 1,
                modifiers: [],
              },
            ]
          : [
              {
                code: LESION_DESTRUCTION_CODES.AtLeast15PremalignantLesions,
                display: 'Destruction of premalignant lesions, 15 or more',
                justification: `${count} premalignant lesions; one unit for 15 or more.`,
                units: 1,
                modifiers: [],
              },
            ];

      if (count > 1 && count < MULTIPLE_PREMALIGNANT_LESIONS_MIN_COUNT)
        lines.push({
          requiresCode: LESION_DESTRUCTION_CODES.FirstPremalignantLesion,
          code: LESION_DESTRUCTION_CODES.AdditionalPremalignantLesion,
          display: 'Destruction of premalignant lesion, each additional',
          justification: 'Each of lesions 2 to 14.',
          units: count - 1,
          modifiers: [],
        });

      return buildEvaluation({ suggestions: lines });
    }

    if (facts.category === LESION_CATEGORY.SkinTags) {
      const lines: CodeSuggestion[] = [
        {
          code: LESION_DESTRUCTION_CODES.UpTo15SkinTags,
          display: 'Removal of skin tags, up to 15',
          justification: `${count} skin tags; one unit for up to 15.`,
          units: 1,
          modifiers: [],
        },
      ];

      if (count > FIRST_SKIN_TAG_BAND)
        lines.push({
          requiresCode: LESION_DESTRUCTION_CODES.UpTo15SkinTags,
          code: LESION_DESTRUCTION_CODES.AdditionalTenSkinTags,
          display: 'Removal of skin tags, each additional 10',
          justification: 'Each further 10 tags or part of 10.',
          units: Math.ceil((count - FIRST_SKIN_TAG_BAND) / ADDITIONAL_SKIN_TAG_BAND),
          modifiers: [],
        });

      return buildEvaluation({ suggestions: lines });
    }

    // CMS MAC A57482, Coding Information §1 (link above): count selects the code; both use one unit.
    return buildEvaluation({
      suggestions: [
        {
          code:
            count < MULTIPLE_BENIGN_LESIONS_MIN_COUNT
              ? LESION_DESTRUCTION_CODES.UpTo14BenignLesions
              : LESION_DESTRUCTION_CODES.AtLeast15BenignLesions,
          display: 'Destruction of benign lesions',
          justification: `${count} benign lesions; one unit for the applicable count band.`,
          units: 1,
          modifiers: [],
        },
      ],
    });
  },
  dailyLimits: {
    [LESION_DESTRUCTION_CODES.UpTo14BenignLesions]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServicePolicy,
    },
    [LESION_DESTRUCTION_CODES.AtLeast15BenignLesions]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServicePolicy,
    },
    [LESION_DESTRUCTION_CODES.FirstPremalignantLesion]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [LESION_DESTRUCTION_CODES.AdditionalPremalignantLesion]: {
      maxUnits: 13,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [LESION_DESTRUCTION_CODES.AtLeast15PremalignantLesions]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [LESION_DESTRUCTION_CODES.UpTo15SkinTags]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [LESION_DESTRUCTION_CODES.AdditionalTenSkinTags]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
  },
  // CMS MAC A57482: lesion type/count/site, destruction and medical necessity.
  // https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleid=57482
  documentationChecklist: () => [
    'Record lesion identity, exact count and sites, supporting the selected lesion category.',
    'Record treatment method, anesthesia if used, medical necessity (symptoms or functional impact), outcome and aftercare.',
  ],
};

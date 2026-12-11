/** Nail avulsion and permanent nail removal (matrixectomy), target CPT 2026.
 * CMS MPFS RVU26A rows 11730, 11732 and 11750 corroborate code identity (short descriptors).
 * https://www.cms.gov/files/zip/rvu26a.zip
 * CMS Practitioner MUE 2026-10-01 supplies the daily unit caps (11730: 1, 11732: 4, 11750: 6).
 * https://www.cms.gov/files/zip/medicare-ncci-2026-q4-practitioner-services-mue-table.zip
 * Digit modifiers FA–F9 and TA–T9 are HCPCS Level II anatomic modifiers; one per billing line, never modifier 50.
 * Exact complete descriptor verification requires the licensed CPT codebook.
 */
import { buildEvaluation, missing, MueAdjudication } from '../cpt';
import { CodeSuggestion, ENTRY_SCOPE, NOTHING_TO_CITE, ProcedureFamilyModel } from '../model.types';
import { PROCEDURE_NAMES } from '../procedure-names';
import {
  CodingField,
  readNumber,
  readRows,
  ScalarCodingField,
  StructuredFacts,
  StructuredRow,
} from '../structured-fields';

const NAIL_REMOVAL_CODES = {
  Avulsion: '11730',
  AdditionalAvulsion: '11732',
  MatrixDestruction: '11750',
} as const;
type NailRemovalCode = (typeof NAIL_REMOVAL_CODES)[keyof typeof NAIL_REMOVAL_CODES];

/** Medicare MUE for 11732. Nails past this cap are left off the suggestion with a payer note. */
const ADDITIONAL_AVULSION_DAILY_MAX = 4;

export const NAIL_MATRIX = {
  Intact: 'left intact',
  Phenol: 'destroyed chemically (phenol)',
  OtherChemical: 'destroyed chemically (other)',
  Excised: 'excised surgically',
} as const;

const CHEMICAL_MATRIX: readonly unknown[] = [NAIL_MATRIX.Phenol, NAIL_MATRIX.OtherChemical];
const isChemicalMatrix = (nail: StructuredFacts): boolean => CHEMICAL_MATRIX.includes(nail.matrix);

const extents = ['partial – medial border', 'partial – lateral border', 'partial – both borders', 'complete'];

/** HCPCS digit modifiers by side: FA/TA are the left thumb/great toe, F1–F4/T1–T4 the other left digits,
 * F5/T5 the right thumb/great toe, F6–F9/T6–T9 the other right digits. */
const DIGIT_MODIFIERS: Record<string, { left: string; right: string }> = {
  thumb: { left: 'FA', right: 'F5' },
  'index finger': { left: 'F1', right: 'F6' },
  'middle finger': { left: 'F2', right: 'F7' },
  'ring finger': { left: 'F3', right: 'F8' },
  'little finger': { left: 'F4', right: 'F9' },
  'great toe': { left: 'TA', right: 'T5' },
  '2nd toe': { left: 'T1', right: 'T6' },
  '3rd toe': { left: 'T2', right: 'T7' },
  '4th toe': { left: 'T3', right: 'T8' },
  '5th toe': { left: 'T4', right: 'T9' },
};

const digits = Object.keys(DIGIT_MODIFIERS);
const sides = ['left', 'right'];

/** Every nail is one sentence: "[extent] removal of the [digit] nail ([side]); matrix [treatment]." */
const nailFields: ScalarCodingField[] = [
  { key: 'extent', label: 'Extent', kind: 'select', options: extents, neededForCoding: true },
  { key: 'digit', label: 'Digit', kind: 'select', options: digits, neededForCoding: true },
  { key: 'side', label: 'Side', kind: 'select', options: sides, neededForCoding: true },
  {
    key: 'matrix',
    label: 'Matrix treatment',
    kind: 'select',
    options: Object.values(NAIL_MATRIX),
    neededForCoding: true,
  },
  {
    key: 'applications',
    label: 'Applications',
    kind: 'number',
    min: 1,
    step: 1,
    details: true,
    visible: isChemicalMatrix,
  },
  {
    key: 'secondsPerApplication',
    label: 'Seconds per application',
    kind: 'number',
    min: 1,
    step: 1,
    details: true,
    visible: isChemicalMatrix,
  },
  { key: 'nailBedFindings', label: 'Nail bed findings', kind: 'text', details: true },
];

export const NAIL_DETAIL_KEYS = nailFields.filter((field) => field.details).map((field) => field.key);

const neededFields = nailFields.filter((field) => field.neededForCoding === true);

const fields: CodingField[] = [{ key: 'nails', label: 'Nails', rowLabel: 'Nail', kind: 'rows', fields: nailFields }];

/** The note's sentence for one nail, from whatever has been answered so far. */
export function nailSentence(nail: StructuredRow): string {
  const applications = readNumber(nail, 'applications');
  const seconds = readNumber(nail, 'secondsPerApplication');
  const timing =
    applications !== undefined && seconds !== undefined
      ? `, ${applications} × ${seconds} s`
      : applications !== undefined
      ? `, ${applications} applications`
      : seconds !== undefined
      ? `, ${seconds} s per application`
      : '';
  const sentence =
    `${nail.extent ? `${nail.extent} removal` : 'Removal'} of the ${nail.digit ? `${nail.digit} ` : ''}nail` +
    `${nail.side ? ` (${nail.side})` : ''}${nail.matrix ? `; matrix ${nail.matrix}${timing}` : ''}.`;
  const findings = typeof nail.nailBedFindings === 'string' && nail.nailBedFindings.trim();
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}${findings ? ` Nail bed: ${findings}.` : ''}`;
}

export const nailRemovalFamily: ProcedureFamilyModel<NailRemovalCode> = {
  // Each nail sentence carries its own digit and side, so the standard Site section is not shown.
  capturesSite: true,
  capturesSide: true,
  id: 'nail-removal',
  procedureNames: PROCEDURE_NAMES['nail-removal'],
  displayName: 'Nail removal',
  fields,
  codes: Object.values(NAIL_REMOVAL_CODES),
  noteLines: (facts) => ({ lines: readRows(facts, 'nails').map(nailSentence), covers: ['nails'] }),
  suggest: (facts) => {
    const nails = readRows(facts, 'nails');

    if (!nails.length) return missing('Nails');

    // Name the nail as the form numbers it: with several rows on screen, a bare "Side" does not say which.
    const unanswered = nails.flatMap((nail, index) =>
      neededFields.filter((field) => !nail[field.key]).map((field) => `Nail ${index + 1}: ${field.label}`)
    );

    if (unanswered.length) return missing(...unanswered);

    const charted = new Set<string>();

    for (const nail of nails) {
      const key = `${nail.side} ${nail.digit}`;

      if (charted.has(key))
        return buildEvaluation({
          findings: [
            {
              level: 'required',
              scope: ENTRY_SCOPE,
              evidence: NOTHING_TO_CITE,
              message: `The ${key} nail is charted twice. Chart each nail once.`,
            },
          ],
        });

      charted.add(key);
    }

    const lines: CodeSuggestion[] = [];
    const payerNotes: string[] = [];
    let avulsions = 0;

    for (const nail of nails) {
      const modifier = DIGIT_MODIFIERS[String(nail.digit)]?.[nail.side === 'left' ? 'left' : 'right'];
      const modifiers = modifier ? [modifier] : [];

      if (nail.matrix !== NAIL_MATRIX.Intact) {
        lines.push({
          code: NAIL_REMOVAL_CODES.MatrixDestruction,
          display: 'Nail removal with matrix destruction',
          justification: `Matrix ${nail.matrix}.`,
          units: 1,
          modifiers,
        });
        continue;
      }

      avulsions += 1;

      if (avulsions === 1)
        lines.push({
          code: NAIL_REMOVAL_CODES.Avulsion,
          display: 'Nail avulsion',
          justification: 'First nail plate removed with the matrix left intact.',
          units: 1,
          modifiers,
        });
      else if (avulsions - 1 <= ADDITIONAL_AVULSION_DAILY_MAX)
        lines.push({
          requiresCode: NAIL_REMOVAL_CODES.Avulsion,
          code: NAIL_REMOVAL_CODES.AdditionalAvulsion,
          display: 'Additional nail avulsion',
          justification: 'Additional nail plate removed with the matrix left intact.',
          units: 1,
          modifiers,
        });
      else
        payerNotes.push(
          `Medicare allows at most ${ADDITIONAL_AVULSION_DAILY_MAX} units of ${NAIL_REMOVAL_CODES.AdditionalAvulsion} per day. Extra units are denied unless appealed with documentation.`
        );
    }

    return buildEvaluation({ suggestions: lines, findings: [], payerNotes: [...new Set(payerNotes)] });
  },
  dailyLimits: {
    [NAIL_REMOVAL_CODES.Avulsion]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [NAIL_REMOVAL_CODES.AdditionalAvulsion]: {
      maxUnits: ADDITIONAL_AVULSION_DAILY_MAX,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [NAIL_REMOVAL_CODES.MatrixDestruction]: {
      maxUnits: 6,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
  },
  documentationChecklist: () => [
    'Identify each nail by digit and side, how much of the plate was removed and whether the matrix was left intact, destroyed or excised.',
    'For a chemical matrixectomy, record the agent, the number of applications and the seconds per application; describe the nail bed and aftercare.',
  ],
  // The form opens with one nail sentence ready to fill; there are no older structured fields to migrate.
  readLegacyFacts: () => ({ nails: [{}] }),
};

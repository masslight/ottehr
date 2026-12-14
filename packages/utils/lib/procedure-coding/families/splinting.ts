/** Implements the cited rules using explicit form answers. Target code set: CPT 2026.
 * CMS NCCI 2026 Chapter IV §G.2–3,6–8: dressing/surgery exclusions and initial care; Noridian A56112: prefabrication.
 * CMS MPFS RVU26A rows 29105–29580 corroborate code identities and bilateral indicators, not full CPT guidelines.
 * https://www.cms.gov/files/zip/rvu26a.zip
 * Original, Ch.IV: "Casting/splinting/strapping CPT codes shall not be reported for application of a dressing after a therapeutic procedure."
 * https://www.cms.gov/files/document/04-chapter4-ncci-medicare-policy-manual-2026-final.pdf
 * https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleid=56112
 */
import { buildEvaluation, candidate, lateralityModifiers, missing, MueAdjudication, noCode } from '../cpt';
import { SPLINTING_PTP_EDITS } from '../medicare-ptp';
import {
  CodeCandidateSet,
  CodeSuggestion,
  ENTRY_SCOPE,
  FamilyEvaluation,
  LegacyProcedureFields,
  NOTHING_TO_CITE,
  ProcedureFamilyModel,
} from '../model.types';
import { PROCEDURE_NAMES } from '../procedure-names';
import { CODING_SOURCES } from '../sources';
import { CodingField, readNumber, selectedSide, StructuredFacts } from '../structured-fields';

const SPLINT_REGION = {
  LongArm: 'long arm',
  Forearm: 'forearm',
  Finger: 'finger',
  LongLeg: 'long leg',
  ShortLeg: 'short leg',
  Thorax: 'thorax',
  Shoulder: 'shoulder',
  ElbowWrist: 'elbow/wrist',
  Hip: 'hip',
  Knee: 'knee',
  AnkleFoot: 'ankle/foot',
  UnnaBoot: 'Unna boot',
  LowBack: 'low back',
} as const;

const SPLINTING_CODES = {
  LongArmSplint: '29105',
  StaticForearmSplint: '29125',
  StaticFingerSplint: '29130',
  LongLegSplint: '29505',
  ShortLegSplint: '29515',
  ThoraxStrapping: '29200',
  ShoulderStrapping: '29240',
  ElbowOrWristStrapping: '29260',
  HandOrFingerStrapping: '29280',
  HipStrapping: '29520',
  KneeStrapping: '29530',
  AnkleOrFootStrapping: '29540',
  UnnaBoot: '29580',
  DynamicForearmSplint: '29126',
  DynamicFingerSplint: '29131',
  LongArmCast: '29065',
  ShortArmCast: '29075',
  GauntletCast: '29085',
  FingerCast: '29086',
  LongLegCast: '29345',
  ShortLegCast: '29405',
  ShortLegWalkingCast: '29425',
  UnlistedCastingOrStrapping: '29799',
} as const;

const SPLINT_CARE = {
  Initial: 'initial stabilization',
  // The supplied scope includes medically necessary replacement during/after follow-up.
  // CPT guideline reproduced by KZA (2015); this is not established by NCCI's initial-care paragraphs alone.
  // https://www.kzanow.com/coding-coaches/are-cast-re-applications-included-in-the-global-period
  Replacement: 'replacement during/after follow-up',
  Definitive: 'definitive fracture care',
  Dressing: 'dressing after a procedure',
} as const;

const SPLINT_DEVICE = {
  Splint: 'splint',
  Strap: 'strap',
  Cast: 'cast',
  Prefabricated: 'prefabricated orthotic',
} as const;

type SplintingCode = (typeof SPLINTING_CODES)[keyof typeof SPLINTING_CODES];

// Thorax and low back devices wrap the trunk, so they take no side.
const NO_SIDE_REGIONS: readonly unknown[] = [SPLINT_REGION.Thorax, SPLINT_REGION.LowBack];

// A finger strap (29280) is one unit per hand, so the finger count applies to a splint or cast only.
const countsFingers = (facts: StructuredFacts): boolean =>
  facts.region === SPLINT_REGION.Finger && facts.device !== SPLINT_DEVICE.Strap;
// A strap note saved before this release with more than one finger still shows its count, so saving it again
// doesn't drop it. The count never changes a strap's code.
const showsFingerCount = (facts: StructuredFacts): boolean =>
  countsFingers(facts) || (facts.region === SPLINT_REGION.Finger && typeof facts.count === 'number' && facts.count > 1);

const fields: readonly CodingField[] = [
  {
    key: 'device',
    neededForCoding: true,
    label: 'Device',
    kind: 'select',
    options: Object.values(SPLINT_DEVICE),
  },
  {
    key: 'region',
    neededForCoding: true,
    label: 'Body region',
    kind: 'select',
    options: Object.values(SPLINT_REGION),
  },
  {
    key: 'mobility',
    label: 'Splint mobility',
    kind: 'select',
    options: ['static', 'dynamic'],
    defaultValue: 'static',
    visible: (facts) => facts.device === SPLINT_DEVICE.Splint,
  },
  {
    key: 'care',
    label: 'Care context',
    kind: 'select',
    options: Object.values(SPLINT_CARE),
    defaultValue: SPLINT_CARE.Initial,
  },
  {
    key: 'fabricated',
    label: 'Fabricated from raw materials',
    kind: 'checkbox',
    defaultValue: false,
    visible: (facts) => facts.device === SPLINT_DEVICE.Splint,
  },
  { key: 'sameAreaSurgery', label: 'Same-area surgery', kind: 'checkbox', defaultValue: false },
  {
    key: 'side',
    neededForCoding: (facts) => !NO_SIDE_REGIONS.includes(facts.region),
    label: 'Side',
    kind: 'select',
    options: ['left', 'right', 'both'],
    defaultValue: undefined,
  },
  {
    key: 'count',
    neededForCoding: true,
    label: 'Fingers treated',
    kind: 'number',
    defaultValue: 1,
    min: 0,
    step: 1,
    visible: showsFingerCount,
  },
];

// Code inventories are constants local to this family; they are not an interpreted rule language.
// Coding policy (dabrams, 2026-12-05) for ankle/foot, knee and elbow/wrist splints: no CPT code names these
// pairs, and the code for the same body part is the closest match. Shoulder, thorax and hip have no splint code.
const splints: Partial<Record<string, SplintingCode>> = {
  [SPLINT_REGION.LongArm]: SPLINTING_CODES.LongArmSplint,
  [SPLINT_REGION.Forearm]: SPLINTING_CODES.StaticForearmSplint,
  [SPLINT_REGION.ElbowWrist]: SPLINTING_CODES.StaticForearmSplint,
  [SPLINT_REGION.Finger]: SPLINTING_CODES.StaticFingerSplint,
  [SPLINT_REGION.LongLeg]: SPLINTING_CODES.LongLegSplint,
  [SPLINT_REGION.Knee]: SPLINTING_CODES.LongLegSplint,
  [SPLINT_REGION.ShortLeg]: SPLINTING_CODES.ShortLegSplint,
  [SPLINT_REGION.AnkleFoot]: SPLINTING_CODES.ShortLegSplint,
};

// Coding policy (dabrams, 2026-12-05) for forearm, long arm, short leg and long leg straps: the code for the
// same body part. 29280 is one unit per hand because its description says "hand or finger".
const straps: Partial<Record<string, SplintingCode>> = {
  [SPLINT_REGION.Thorax]: SPLINTING_CODES.ThoraxStrapping,
  [SPLINT_REGION.Shoulder]: SPLINTING_CODES.ShoulderStrapping,
  [SPLINT_REGION.ElbowWrist]: SPLINTING_CODES.ElbowOrWristStrapping,
  [SPLINT_REGION.Forearm]: SPLINTING_CODES.ElbowOrWristStrapping,
  [SPLINT_REGION.LongArm]: SPLINTING_CODES.ElbowOrWristStrapping,
  [SPLINT_REGION.Finger]: SPLINTING_CODES.HandOrFingerStrapping,
  [SPLINT_REGION.Hip]: SPLINTING_CODES.HipStrapping,
  [SPLINT_REGION.Knee]: SPLINTING_CODES.KneeStrapping,
  [SPLINT_REGION.LongLeg]: SPLINTING_CODES.KneeStrapping,
  [SPLINT_REGION.AnkleFoot]: SPLINTING_CODES.AnkleOrFootStrapping,
  [SPLINT_REGION.ShortLeg]: SPLINTING_CODES.AnkleOrFootStrapping,
  [SPLINT_REGION.UnnaBoot]: SPLINTING_CODES.UnnaBoot,
};

// Coding policy (dabrams, 2026-12-05): the form's Body region doesn't say which cast type was used, so the
// cast code that covers that body part is suggested, with the narrower cast type under "Also possible".
const casts: Partial<Record<string, { code: SplintingCode; alsoPossible?: CodeCandidateSet }>> = {
  [SPLINT_REGION.LongArm]: { code: SPLINTING_CODES.LongArmCast },
  [SPLINT_REGION.Forearm]: {
    code: SPLINTING_CODES.ShortArmCast,
    alsoPossible: {
      summary: 'Also possible: 29085 if the cast covers only the hand and lower forearm.',
      candidates: [
        candidate(SPLINTING_CODES.GauntletCast, 'Gauntlet cast', 'Cast covers only the hand and lower forearm'),
      ],
    },
  },
  [SPLINT_REGION.Finger]: { code: SPLINTING_CODES.FingerCast },
  [SPLINT_REGION.LongLeg]: { code: SPLINTING_CODES.LongLegCast },
  [SPLINT_REGION.ShortLeg]: {
    code: SPLINTING_CODES.ShortLegCast,
    alsoPossible: {
      summary: 'Also possible: 29425 if the cast is made to walk on.',
      candidates: [candidate(SPLINTING_CODES.ShortLegWalkingCast, 'Short leg walking cast', 'Cast is made to walk on')],
    },
  },
};
casts[SPLINT_REGION.AnkleFoot] = casts[SPLINT_REGION.ShortLeg];

const ARM_CASTS = [
  candidate(SPLINTING_CODES.LongArmCast, 'Long arm cast', 'Arm cast: long arm'),
  candidate(SPLINTING_CODES.ShortArmCast, 'Short arm cast', 'Arm cast: short arm'),
  candidate(SPLINTING_CODES.GauntletCast, 'Gauntlet cast', 'Arm cast: gauntlet (hand and lower forearm)'),
  candidate(SPLINTING_CODES.FingerCast, 'Finger cast', 'Arm cast: finger'),
];
const LEG_CASTS = [
  candidate(SPLINTING_CODES.LongLegCast, 'Long leg cast', 'Leg cast: long leg'),
  candidate('29355', 'Long leg walker cast', 'Leg cast: long leg walker (a long leg cast made to walk on)'),
  candidate('29365', 'Cylinder cast', 'Leg cast: cylinder (thigh to ankle)'),
  candidate(SPLINTING_CODES.ShortLegCast, 'Short leg cast', 'Leg cast: short leg'),
  candidate(SPLINTING_CODES.ShortLegWalkingCast, 'Short leg walking cast', 'Leg cast: short leg walking'),
];
const BODY_CASTS = [
  candidate('29035', 'Body cast, shoulder to hips', 'Body cast (shoulder to hips): trunk only'),
  candidate('29040', 'Body cast including head', 'Body cast (shoulder to hips): with the head'),
  candidate('29044', 'Body cast including 1 thigh', 'Body cast (shoulder to hips): with 1 thigh'),
  candidate('29046', 'Body cast including both thighs', 'Body cast (shoulder to hips): with both thighs'),
];
const SHOULDER_OR_HIP_CASTS = [
  candidate('29055', 'Shoulder spica cast', 'Shoulder or hip cast: shoulder spica (wraps the trunk and arm)'),
  candidate('29058', 'Plaster Velpeau cast', 'Shoulder or hip cast: plaster Velpeau (holds the arm against the chest)'),
  candidate('29305', 'Hip spica cast, 1 leg', 'Shoulder or hip cast: hip spica with 1 leg'),
  candidate(
    '29325',
    'Hip spica cast, both legs',
    'Shoulder or hip cast: hip spica with both legs or 1 and a half legs'
  ),
];
const TRUNK_CAST_REGIONS: readonly unknown[] = [SPLINT_REGION.Thorax, SPLINT_REGION.Shoulder, SPLINT_REGION.Hip];

const UNLISTED_CODE_REMINDER =
  '29799 is an unlisted code. Payers need a description of the splint and a comparable code.';

function suggestCast(facts: StructuredFacts, region: string): FamilyEvaluation {
  const cast = casts[region];

  // The list doesn't wait for Side.
  if (!cast)
    return buildEvaluation({
      possible: {
        summary: 'Casts are coded by cast type and body part.',
        source: CODING_SOURCES.NcciChapter4,
        candidates: [
          ...ARM_CASTS,
          ...LEG_CASTS,
          ...(TRUNK_CAST_REGIONS.includes(region) ? [...BODY_CASTS, ...SHOULDER_OR_HIP_CASTS] : []),
        ],
      },
    });

  const count = countsFingers(facts) ? readNumber(facts, 'count') : 1;

  if (!count || !Number.isInteger(count)) return missing('Fingers treated');

  if (!facts.side) return missing('Side');

  const modifiers = lateralityModifiers(facts.side);

  // The alternate is checked like the suggested code, so it expects the same side modifier once billed.
  return buildEvaluation({
    suggestions: [
      {
        code: cast.code,
        display: 'Application of cast',
        justification: `Documented device, body region and ${facts.care}.`,
        units: count,
        modifiers,
      },
    ],
    alsoPossible: cast.alsoPossible && {
      ...cast.alsoPossible,
      candidates: cast.alsoPossible.candidates.map((alternate) => ({ ...alternate, modifiers })),
    },
  });
}

export const splintingFamily: ProcedureFamilyModel<SplintingCode> = {
  codePairEdits: SPLINTING_PTP_EDITS,
  capturesSite: true,
  capturesSide: true,
  id: 'splinting',
  procedureNames: PROCEDURE_NAMES['splinting'],
  displayName: 'Splint/strap application',
  fields,
  codes: Object.values(SPLINTING_CODES),
  // The first rule that fits is used. NCCI Ch.IV: casting codes aren't billed with fracture treatment, for a
  // dressing after a procedure, or with surgery on the same area, so those rules come before the cast codes.
  suggest: (facts) => {
    if (facts.care === SPLINT_CARE.Definitive)
      return buildEvaluation({
        possible: {
          summary:
            'The cast or splint is included in the fracture treatment code. Use the closed fracture treatment code for the bone treated (21315–28665).',
          source: CODING_SOURCES.NcciChapter4,
          candidates: [],
        },
      });

    // NCCI IV §G.2: a dressing after a procedure is included in that procedure.
    if (facts.care === SPLINT_CARE.Dressing)
      return noCode('Dressing application is included in the preceding procedure.');

    if (facts.sameAreaSurgery) return noCode('Application is included in surgery or uses a prefabricated device.');

    // Coding policy (dabrams, 2026-12-05): an Unna boot has one code whether charted as a splint or a strap, and
    // it is wrapped on the patient, so "Fabricated from raw materials" doesn't matter.
    const unnaBootSplint = facts.device === SPLINT_DEVICE.Splint && facts.region === SPLINT_REGION.UnnaBoot;

    if (facts.device === SPLINT_DEVICE.Splint && !facts.fabricated && !unnaBootSplint)
      return noCode('Application is included in surgery or uses a prefabricated device.');

    if (facts.device === SPLINT_DEVICE.Prefabricated)
      return noCode('Prefabricated-device application has no separate application code.');

    if (!facts.device || !facts.region) return missing('Device', 'Body region');

    const region = String(facts.region);

    if (facts.device === SPLINT_DEVICE.Cast) return suggestCast(facts, region);

    if (facts.device === SPLINT_DEVICE.Strap && region === SPLINT_REGION.LowBack)
      return noCode('Low-back strapping is not a covered application code.');

    let cpt: SplintingCode | undefined = (facts.device === SPLINT_DEVICE.Splint ? splints : straps)[region];

    if (unnaBootSplint) cpt = SPLINTING_CODES.UnnaBoot;
    // Coding policy (dabrams, 2026-12-05): 29799 for a low back splint and for a dynamic splint outside the
    // forearm and finger, because no CPT code names them.
    else if (facts.device === SPLINT_DEVICE.Splint && region === SPLINT_REGION.LowBack)
      cpt = SPLINTING_CODES.UnlistedCastingOrStrapping;
    else if (facts.device === SPLINT_DEVICE.Splint && facts.mobility === 'dynamic') {
      if (region === SPLINT_REGION.Forearm) cpt = SPLINTING_CODES.DynamicForearmSplint;
      else if (region === SPLINT_REGION.Finger) cpt = SPLINTING_CODES.DynamicFingerSplint;
      else cpt = SPLINTING_CODES.UnlistedCastingOrStrapping;
    }

    if (!cpt) return noCode('No splint code for this region.');

    const count = countsFingers(facts) ? readNumber(facts, 'count') : 1;

    if (!count || !Number.isInteger(count)) return missing('Fingers treated');

    if (!facts.side && !NO_SIDE_REGIONS.includes(region)) return missing('Side');

    const unlisted = cpt === SPLINTING_CODES.UnlistedCastingOrStrapping;
    const line: CodeSuggestion = {
      code: cpt,
      display: 'Application of splint or strapping',
      justification: `Documented device, body region and ${facts.care}.`,
      units: count,
      // 29799 can't take modifier 50: both sides are one line, and the reminder covers describing both splints.
      modifiers:
        NO_SIDE_REGIONS.includes(region) || (unlisted && facts.side === 'both') ? [] : lateralityModifiers(facts.side),
    };

    return buildEvaluation({
      suggestions: [line],
      findings: unlisted
        ? [{ level: 'bestPractice', scope: ENTRY_SCOPE, evidence: NOTHING_TO_CITE, message: UNLISTED_CODE_REMINDER }]
        : [],
    });
  },
  dailyLimits: {
    [SPLINTING_CODES.LongArmSplint]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.StaticForearmSplint]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.DynamicForearmSplint]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.StaticFingerSplint]: { maxUnits: 3, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.DynamicFingerSplint]: {
      maxUnits: 2,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [SPLINTING_CODES.ThoraxStrapping]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.ShoulderStrapping]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.ElbowOrWristStrapping]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [SPLINTING_CODES.HandOrFingerStrapping]: {
      maxUnits: 2,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [SPLINTING_CODES.LongLegSplint]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.ShortLegSplint]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.HipStrapping]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.KneeStrapping]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.AnkleOrFootStrapping]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.UnnaBoot]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
    [SPLINTING_CODES.LongArmCast]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.ShortArmCast]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.GauntletCast]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.FingerCast]: { maxUnits: 2, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.LongLegCast]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.ShortLegCast]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServiceClinical },
    [SPLINTING_CODES.ShortLegWalkingCast]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [SPLINTING_CODES.UnlistedCastingOrStrapping]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
  },
  documentationChecklist: (facts) => [
    'Record condition, region/side, device, materials and static/dynamic construction when applicable.',
    'Record initial stabilization/referral or replacement context, who applied the device and applicable order/supervision.',
    'Record post-application neurovascular findings, supplies and follow-up instructions.',
    ...(countsFingers(facts) ? ['Identify each finger treated and the applicable digit modifier.'] : []),
    ...(facts.region === SPLINT_REGION.UnnaBoot ? ['State the indication for compression.'] : []),
  ],
  readLegacyFacts: (input: LegacyProcedureFields) => {
    const regions: Partial<Record<string, string>> = {
      'Short Arm Splint': SPLINT_REGION.Forearm,
      'Long Arm Splint': SPLINT_REGION.LongArm,
      'Finger Splint': SPLINT_REGION.Finger,
      'Short Leg Splint': SPLINT_REGION.ShortLeg,
      'Long Leg Splint': SPLINT_REGION.LongLeg,
    };
    const matched = (input.technique ?? []).filter((option) => regions[option]);

    // Sugar-tong names deliberately do not decide the region: this remains the provider's choice.
    return {
      side: selectedSide(input),
      region: matched.length === 1 ? regions[matched[0]] : undefined,
      device: matched.length
        ? SPLINT_DEVICE.Splint
        : input.technique?.includes('Strapping')
        ? SPLINT_DEVICE.Strap
        : undefined,
      fabricated: input.suppliesUsed?.some((option) => option === 'Fiberglass' || option === 'Plaster') ?? false,
    };
  },
};

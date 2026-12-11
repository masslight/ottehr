/** Nebulizer answers shared by the coding family and its note: option lists, assessment readers and timing. */
import { readNumber, readStrings, StructuredFacts, StructuredRow } from '../structured-fields';
import { clockMinutes } from './injection-infusion';

export const NEBULIZER_CONTEXT = {
  AcuteObstruction: 'acute obstruction',
  SputumInduction: 'sputum induction',
  BronchodilationTesting: 'bronchodilation testing',
  NoTreatment: 'no treatment',
} as const;

export const SPO2_MEASURED_ON = { RoomAir: 'room air', Oxygen: 'oxygen' } as const;
export const BREATH_SOUNDS_CLEAR = 'clear';
export const BREATH_SOUNDS = [
  BREATH_SOUNDS_CLEAR,
  'expiratory wheezes',
  'inspiratory and expiratory wheezes',
  'diminished air movement',
  'rhonchi',
  'crackles',
  'stridor',
];
export const WORK_OF_BREATHING = [
  'normal',
  'mildly increased',
  'moderately increased (retractions)',
  'severely increased (accessory muscle use)',
];
export const NEBULIZER_DEVICES = ['mask', 'mouthpiece', 'blow-by'];
export const NEBULIZER_DRIVERS = ['oxygen', 'compressed air'];
export const TREATMENT_RESPONSES = ['improved', 'partially improved', 'no change', 'worse'];
export const SIDE_EFFECTS_NONE = 'none';
export const SIDE_EFFECTS = [SIDE_EFFECTS_NONE, 'tachycardia', 'tremor', 'nervousness', 'nausea', 'other'];
export const DEVICE_TEACHING = {
  None: 'none',
  Nebulizer: 'nebulizer',
  MdiWithSpacer: 'MDI with spacer',
  Mdi: 'MDI',
} as const;

export const ASSESSMENT_NAMES = [
  'hr',
  'rr',
  'spo2',
  'oxygen',
  'o2Flow',
  'breathSounds',
  'workOfBreathing',
  'peakFlow',
] as const;
export type AssessmentName = (typeof ASSESSMENT_NAMES)[number];

/** `before` + `spo2` → `beforeSpo2`; the reassessment rows use the bare names. */
export const assessmentKey = (prefix: string, name: AssessmentName): string =>
  prefix ? `${prefix}${name[0].toUpperCase()}${name.slice(1)}` : name;

export interface Assessment {
  hr?: number;
  rr?: number;
  spo2?: number;
  oxygen?: string;
  o2Flow?: number;
  breathSounds: string[];
  workOfBreathing?: string;
  peakFlow?: number;
}

export function readAssessment(source: StructuredFacts | StructuredRow, prefix = ''): Assessment {
  const key = (name: AssessmentName): string => assessmentKey(prefix, name);
  const text = (name: AssessmentName): string | undefined => {
    const value = source[key(name)];
    return typeof value === 'string' ? value : undefined;
  };
  return {
    hr: readNumber(source, key('hr')),
    rr: readNumber(source, key('rr')),
    spo2: readNumber(source, key('spo2')),
    oxygen: text('oxygen'),
    o2Flow: readNumber(source, key('o2Flow')),
    breathSounds: readStrings(source, key('breathSounds')),
    workOfBreathing: text('workOfBreathing'),
    peakFlow: readNumber(source, key('peakFlow')),
  };
}

/** The findings that make an assessment count as documented for coding. */
export function assessmentGaps(assessment: Assessment): string[] {
  return [
    ...(assessment.spo2 === undefined ? ['SpO2 (%)'] : []),
    ...(assessment.breathSounds.length ? [] : ['Breath sounds']),
    ...(assessment.workOfBreathing ? [] : ['Work of breathing']),
  ];
}

export const BEFORE_ASSESSMENT = 'before';
export const AFTER_ASSESSMENT = 'after';

/** Minutes of one treatment; an end at or before the start is not a duration (a reminder, never midnight). */
export function treatmentMinutes(row: StructuredRow): number | undefined {
  const start = clockMinutes(row.start);
  const stop = clockMinutes(row.stop);
  return start !== undefined && stop !== undefined && stop > start ? stop - start : undefined;
}

/** NCCI XI §J.7–8: back-to-back treatments in one episode are timed together. */
export function episodeMinutes(treatments: readonly StructuredRow[]): number {
  return treatments.reduce((total, row) => total + (treatmentMinutes(row) ?? 0), 0);
}

/** Nebulizer treatment, target CPT 2026; CMS NCCI XI §J.7–8, pp. XI-19–20.
 * https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
 * These paragraphs define the 94060 exclusion, one 94640 per episode, repeat-episode modifier 76,
 * and the continuous-treatment-over-one-hour pathway (94644/94645, "exceeding one hour", so exactly
 * 60 minutes is still 94640). Daily caps follow the NCCI MUE table (OTR-4017 corrections 2–3).
 * Acute obstruction is a product default. Ottehr follows NCCI (Medicare) for all practices.
 */
import { buildEvaluation, coder, CPT_MODIFIERS, missing, MueAdjudication, noCode } from '../cpt';
import { NEBULIZER_PTP_EDITS } from '../medicare-ptp';
import { CodeSuggestion, ProcedureFactsInput, ProcedureFamilyModel } from '../model.types';
import { PROCEDURE_NAMES } from '../procedure-names';
import { CodingField, FlatCodingField, readNumber, readRows, StructuredFacts } from '../structured-fields';
import { clockMinutes } from './injection-infusion';
import {
  AFTER_ASSESSMENT,
  ASSESSMENT_NAMES,
  assessmentGaps,
  assessmentKey,
  AssessmentName,
  BEFORE_ASSESSMENT,
  BREATH_SOUNDS,
  BREATH_SOUNDS_CLEAR,
  DEVICE_TEACHING,
  episodeMinutes,
  NEBULIZER_CONTEXT,
  NEBULIZER_DEVICES,
  NEBULIZER_DRIVERS,
  readAssessment,
  SIDE_EFFECTS,
  SIDE_EFFECTS_NONE,
  SPO2_MEASURED_ON,
  TREATMENT_RESPONSES,
  treatmentMinutes,
  WORK_OF_BREATHING,
} from './nebulizer-facts';
import { nebulizerNoteLines } from './nebulizer-note';

const NEBULIZER_CODES = {
  InhalationTreatment: '94640',
  ContinuousInhalationFirstHour: '94644',
  ContinuousInhalationAdditionalHour: '94645',
  DeviceTeaching: '94664',
} as const;

type NebulizerCode = (typeof NEBULIZER_CODES)[keyof typeof NEBULIZER_CODES];

const MINUTES_PER_HOUR = 60;
// Claims Processing Manual Ch.12 §30.5.E: an additional hour needs more than 30 minutes past the previous hour.
const ADDITIONAL_HOUR_MIN_MINUTES = 31;
// NCCI MUE table (OTR-4017 corrections 2–3).
const MAX_DAILY_94640_UNITS = 4;
const MAX_DAILY_94645_UNITS = 2;

const dailyCapNote = (code: NebulizerCode, units: number): string =>
  `Medicare allows at most ${units} units of ${code} per day. Extra units are denied unless appealed with documentation.`;

const isAcuteObstruction = (facts: StructuredFacts): boolean => facts.context === NEBULIZER_CONTEXT.AcuteObstruction;

const assessmentFields = (
  prefix: string,
  labelPrefix: string,
  needed: boolean | typeof isAcuteObstruction
): FlatCodingField[] => {
  const key = (name: AssessmentName): string => assessmentKey(prefix, name);
  const label = (text: string): string => (labelPrefix ? `${labelPrefix}: ${text}` : text);
  const fields: FlatCodingField[] = [
    { key: key('hr'), label: label('HR (bpm)'), kind: 'number', min: 0, step: 1 },
    { key: key('rr'), label: label('RR (/min)'), kind: 'number', min: 0, step: 1 },
    { key: key('spo2'), label: label('SpO2 (%)'), kind: 'number', min: 0, max: 100, step: 1, neededForCoding: needed },
    {
      key: key('oxygen'),
      label: label('SpO2 measured on'),
      kind: 'select',
      options: Object.values(SPO2_MEASURED_ON),
      defaultValue: SPO2_MEASURED_ON.RoomAir,
    },
    {
      key: key('o2Flow'),
      label: label('Oxygen flow (L/min)'),
      kind: 'number',
      min: 0,
      step: 0.5,
      visible: (facts) => facts[key('oxygen')] === SPO2_MEASURED_ON.Oxygen,
    },
    {
      key: key('breathSounds'),
      label: label('Breath sounds'),
      kind: 'multi',
      options: BREATH_SOUNDS,
      exclusive: BREATH_SOUNDS_CLEAR,
      neededForCoding: needed,
    },
    {
      key: key('workOfBreathing'),
      label: label('Work of breathing'),
      kind: 'select',
      options: WORK_OF_BREATHING,
      neededForCoding: needed,
    },
    { key: key('peakFlow'), label: label('Peak flow (L/min)'), kind: 'number', min: 0, step: 1 },
  ];
  return fields;
};

const treatmentFields: FlatCodingField[] = [
  // The in-house medication order this treatment gave; the medication text is copied from it for the note.
  { key: 'medicationOrderId', label: 'Medication order', kind: 'text' },
  { key: 'medication', label: 'Medication', kind: 'text', neededForCoding: true },
  { key: 'device', label: 'Device', kind: 'select', options: NEBULIZER_DEVICES, neededForCoding: true },
  { key: 'driver', label: 'Driven by', kind: 'select', options: NEBULIZER_DRIVERS },
  { key: 'flow', label: 'Flow (L/min)', kind: 'number', min: 0, step: 0.5 },
  { key: 'start', label: 'Start time', kind: 'time', neededForCoding: true },
  { key: 'stop', label: 'End time', kind: 'time', neededForCoding: true },
];

const fields: CodingField[] = [
  {
    key: 'context',
    label: 'Treatment context',
    kind: 'select',
    options: Object.values(NEBULIZER_CONTEXT),
    defaultValue: NEBULIZER_CONTEXT.AcuteObstruction,
  },
  {
    key: 'overHour',
    label: 'Continuous treatment over one hour',
    kind: 'checkbox',
    defaultValue: false,
    // No longer asked: the treatment times decide it. A procedure saved with "yes" keeps its answer.
    visible: (facts) => facts.overHour === true,
  },
  {
    key: 'count',
    neededForCoding: true,
    label: 'Episodes of care',
    kind: 'number',
    defaultValue: 1,
    min: 0,
    step: 1,
  },
  ...assessmentFields(BEFORE_ASSESSMENT, 'Before treatment', isAcuteObstruction),
  { key: 'treatments', label: 'Treatments', rowLabel: 'Treatment', kind: 'rows', fields: treatmentFields },
  {
    key: 'reassessments',
    label: 'Reassessments',
    rowLabel: 'Reassessment',
    kind: 'rows',
    fields: assessmentFields('', '', false),
  },
  ...assessmentFields(AFTER_ASSESSMENT, 'After treatment', isAcuteObstruction),
  {
    key: 'response',
    label: 'Response',
    kind: 'select',
    options: TREATMENT_RESPONSES,
    neededForCoding: isAcuteObstruction,
  },
  { key: 'sideEffects', label: 'Side effects', kind: 'multi', options: SIDE_EFFECTS, exclusive: SIDE_EFFECTS_NONE },
  { key: 'deviceTeaching', label: 'Device teaching', kind: 'select', options: Object.values(DEVICE_TEACHING) },
];

/** Quick picks keep the device, driver and flow of each treatment; not this patient's medication, times or findings. */
const QUICK_PICK_EXCLUDES = [
  ...ASSESSMENT_NAMES.map((name) => assessmentKey(BEFORE_ASSESSMENT, name)),
  ...ASSESSMENT_NAMES.map((name) => assessmentKey(AFTER_ASSESSMENT, name)),
  'reassessments',
  'response',
  'sideEffects',
  'treatments.medicationOrderId',
  'treatments.medication',
  'treatments.start',
  'treatments.stop',
];

const documentationGaps = (facts: StructuredFacts, input: ProcedureFactsInput): string[] => {
  const treatments = readRows(facts, 'treatments');
  const gaps = [...(input.diagnoses?.length ? [] : ['Diagnosis']), ...(treatments.length ? [] : ['Treatments'])];
  for (const [index, row] of treatments.entries()) {
    // Name the treatment as the form numbers it: with several rows on screen, a bare "Device" does not say which.
    const inTreatment = (label: string): string => `Treatment ${index + 1}: ${label}`;
    if (!row.medication) gaps.push(inTreatment('Medication'));
    if (!NEBULIZER_DEVICES.includes(String(row.device))) gaps.push(inTreatment('Device'));
    if (clockMinutes(row.start) === undefined) gaps.push(inTreatment('Start time'));
    if (treatmentMinutes(row) === undefined) gaps.push(inTreatment('End time'));
  }
  if (isAcuteObstruction(facts)) {
    gaps.push(
      ...assessmentGaps(readAssessment(facts, BEFORE_ASSESSMENT)).map((label) => `Before treatment: ${label}`),
      ...assessmentGaps(readAssessment(facts, AFTER_ASSESSMENT)).map((label) => `After treatment: ${label}`),
      ...(facts.response ? [] : ['Response'])
    );
  }
  return gaps;
};

export const nebulizerFamily: ProcedureFamilyModel<NebulizerCode> = {
  codePairEdits: NEBULIZER_PTP_EDITS,
  id: 'nebulizer',
  procedureNames: PROCEDURE_NAMES['nebulizer'],
  displayName: 'Nebulizer',
  // The treatment sentences carry the medication, and Response replaces the standard patient response.
  omitsStandardFields: ['site', 'anesthesia', 'specimen', 'patientResponse'],
  fields,
  quickPickExcludes: QUICK_PICK_EXCLUDES,
  noteLines: (facts) => ({
    lines: nebulizerNoteLines(facts),
    covers: fields.map((field) => field.key).filter((key) => !['context', 'overHour', 'count'].includes(key)),
  }),
  codes: Object.values(NEBULIZER_CODES),
  suggest: (facts, input) => {
    if (facts.context === NEBULIZER_CONTEXT.NoTreatment) return noCode('No inhalation treatment documented.');

    if (facts.context === NEBULIZER_CONTEXT.BronchodilationTesting)
      return noCode('Administration is included in bronchodilation testing.');

    const count = readNumber(facts, 'count');

    if (!count || !Number.isInteger(count)) return missing('Episodes of care');

    const treatments = readRows(facts, 'treatments');
    const minutes = episodeMinutes(treatments);

    // The saved "over one hour" answer from before the treatment times were recorded.
    if (facts.overHour === true && minutes <= MINUTES_PER_HOUR)
      return coder('Continuous inhalation treatment lasting over one hour is coded separately.');

    // A note saved before the treatment sentences has answers but no treatments: it codes from its episodes, as
    // it did when it was saved.
    const savedBeforeTreatments = input.structuredFacts !== undefined && !('treatments' in input.structuredFacts);
    const gaps = savedBeforeTreatments ? [] : documentationGaps(facts, input);

    if (gaps.length) return missing(...gaps);

    // NCCI XI pulmonary services: count episodes, not repeated treatments within one episode.
    const suggestions: CodeSuggestion[] = [];
    const payerNotes: string[] = [];
    const continuous = minutes > MINUTES_PER_HOUR;

    if (continuous) {
      suggestions.push({
        code: NEBULIZER_CODES.ContinuousInhalationFirstHour,
        display: 'Continuous inhalation treatment, first hour',
        justification: `Back-to-back treatment: ${minutes} minutes.`,
        units: 1,
        modifiers: [],
      });

      const additionalHours = Math.floor((minutes - ADDITIONAL_HOUR_MIN_MINUTES) / MINUTES_PER_HOUR);

      if (additionalHours > MAX_DAILY_94645_UNITS)
        payerNotes.push(dailyCapNote(NEBULIZER_CODES.ContinuousInhalationAdditionalHour, MAX_DAILY_94645_UNITS));

      if (additionalHours > 0)
        suggestions.push({
          requiresCode: NEBULIZER_CODES.ContinuousInhalationFirstHour,
          code: NEBULIZER_CODES.ContinuousInhalationAdditionalHour,
          display: 'Continuous inhalation treatment, each additional hour',
          justification: 'Additional elapsed treatment time.',
          units: Math.min(additionalHours, MAX_DAILY_94645_UNITS),
          modifiers: [],
        });
    } else {
      suggestions.push({
        code: NEBULIZER_CODES.InhalationTreatment,
        display: 'Inhalation treatment',
        justification:
          treatments.length > 1 ? `${treatments.length} back-to-back treatments in one episode.` : 'First episode.',
        units: 1,
        modifiers: [],
      });
    }

    if (count > 1) {
      const repeatCap = MAX_DAILY_94640_UNITS - (continuous ? 0 : 1);

      if (count - 1 > repeatCap)
        payerNotes.push(dailyCapNote(NEBULIZER_CODES.InhalationTreatment, MAX_DAILY_94640_UNITS));

      suggestions.push({
        code: NEBULIZER_CODES.InhalationTreatment,
        display: 'Inhalation treatment',
        justification: 'Separate repeat episodes.',
        units: Math.min(count - 1, repeatCap),
        modifiers: [CPT_MODIFIERS.RepeatSameClinician],
      });
    }

    // NCCI XI §J: teaching the treatment device is part of 94640; a different device is a separate service.
    // No modifier here: the billing integration adds the distinct-service modifier.
    if (facts.deviceTeaching === DEVICE_TEACHING.Mdi || facts.deviceTeaching === DEVICE_TEACHING.MdiWithSpacer)
      suggestions.push({
        code: NEBULIZER_CODES.DeviceTeaching,
        display: 'Inhaler device teaching',
        justification: `Different device from the treatment: ${facts.deviceTeaching}.`,
        units: 1,
        modifiers: [],
      });

    return buildEvaluation({ suggestions, payerNotes });
  },
  dailyLimits: {
    [NEBULIZER_CODES.InhalationTreatment]: {
      maxUnits: MAX_DAILY_94640_UNITS,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [NEBULIZER_CODES.ContinuousInhalationAdditionalHour]: {
      maxUnits: MAX_DAILY_94645_UNITS,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [NEBULIZER_CODES.DeviceTeaching]: { maxUnits: 1, adjudicationIndicator: MueAdjudication.DateOfServicePolicy },
  },
  // NCCI XI §J.7–8 distinguishes back-to-back treatments from separate episodes. Clinical response is a documentation reminder.
  // https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
  documentationChecklist: (facts) => [
    'Record indication, drug/dose/device, treatment times, administering clinician and applicable supervision.',
    'Record pre/post-treatment respiratory findings, oxygen saturation when measured, response and aftercare.',
    ...((readNumber(facts, 'count') ?? 1) > 1
      ? ['Record departure/return times for separate episodes; back-to-back treatments in one episode count once.']
      : []),
  ],
  // No older form fields map here; the one empty row is how the form opens with a treatment ready to fill.
  readLegacyFacts: () => ({ treatments: [{}] }),
};

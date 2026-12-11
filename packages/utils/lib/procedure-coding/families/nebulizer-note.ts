/** The nebulizer answers as note sentences, the Exam-page line, and the saving-time reminders (OTR-4017). */
import { readRows, readStrings, StructuredFacts, StructuredRow } from '../structured-fields';
import { clockMinutes } from './injection-infusion';
import {
  AFTER_ASSESSMENT,
  Assessment,
  assessmentGaps,
  BEFORE_ASSESSMENT,
  NEBULIZER_CONTEXT,
  readAssessment,
  SPO2_MEASURED_ON,
  treatmentMinutes,
} from './nebulizer-facts';

/** The Exam-page line this procedure owns; saving again replaces the line found by this start. */
export const POST_NEBULIZER_LUNGS_COMMENT_PREFIX = 'Post nebulizer treatment';

const MINUTES_PER_HOUR = 60;

/** "19:05" → "7:05 PM". Clock answers are the local time the provider typed. */
export function clock12(value: unknown): string | undefined {
  const minutes = clockMinutes(value);
  if (minutes === undefined) return undefined;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const meridiem = hours < 12 ? 'AM' : 'PM';
  return `${hours % 12 || 12}:${String(minutes % MINUTES_PER_HOUR).padStart(2, '0')} ${meridiem}`;
}

/** "7:05–7:15 PM", or "11:50 AM–12:10 PM" when the meridiem changes. */
export function clockRange12(start: unknown, stop: unknown): string | undefined {
  const from = clock12(start);
  const to = clock12(stop);
  if (!from || !to) return from ?? to;
  const sameMeridiem = from.slice(-2) === to.slice(-2);
  return `${sameMeridiem ? from.slice(0, -3) : from}–${to}`;
}

const oxygenPhrase = (assessment: Assessment): string =>
  assessment.oxygen === SPO2_MEASURED_ON.Oxygen
    ? `on oxygen${assessment.o2Flow !== undefined ? ` at ${assessment.o2Flow} L/min` : ''}`
    : `on ${SPO2_MEASURED_ON.RoomAir}`;

/** "HR 112 bpm, RR 28/min, SpO2 91% on room air; expiratory wheezes; moderate work of breathing; peak flow 250 L/min" */
export function assessmentPhrase(assessment: Assessment): string | undefined {
  const vitals = [
    ...(assessment.hr !== undefined ? [`HR ${assessment.hr} bpm`] : []),
    ...(assessment.rr !== undefined ? [`RR ${assessment.rr}/min`] : []),
    ...(assessment.spo2 !== undefined ? [`SpO2 ${assessment.spo2}% ${oxygenPhrase(assessment)}`] : []),
  ];
  const parts = [
    ...(vitals.length ? [vitals.join(', ')] : []),
    ...(assessment.breathSounds.length ? [assessment.breathSounds.join(', ')] : []),
    ...(assessment.workOfBreathing ? [`${assessment.workOfBreathing} work of breathing`] : []),
    ...(assessment.peakFlow !== undefined ? [`peak flow ${assessment.peakFlow} L/min`] : []),
  ];
  return parts.length ? parts.join('; ') : undefined;
}

/** "albuterol 2.5 mg via mask, oxygen at 8 L/min, 7:05–7:15 PM" */
export function treatmentPhrase(row: StructuredRow): string | undefined {
  const given = [row.medication, row.device ? `via ${row.device}` : undefined].filter(Boolean).join(' ');
  const range = clockRange12(row.start, row.stop);
  const parts = [
    ...(given ? [given] : []),
    ...(row.driver ? [`${row.driver}${row.flow !== undefined ? ` at ${row.flow} L/min` : ''}`] : []),
    ...(range ? [range] : []),
  ];
  return parts.length ? parts.join(', ') : undefined;
}

/** "Response: improved. Side effects: tremor." */
export function responsePhrase(facts: StructuredFacts): string | undefined {
  const sideEffects = readStrings(facts, 'sideEffects');
  const parts = [
    ...(facts.response ? [`Response: ${facts.response}.`] : []),
    ...(sideEffects.length ? [`Side effects: ${sideEffects.join(', ')}.`] : []),
  ];
  return parts.length ? parts.join(' ') : undefined;
}

/** The visit-note sentences, in the order the form shows them. */
export function nebulizerNoteLines(facts: StructuredFacts): string[] {
  const before = assessmentPhrase(readAssessment(facts, BEFORE_ASSESSMENT));
  const after = assessmentPhrase(readAssessment(facts, AFTER_ASSESSMENT));
  const response = responsePhrase(facts);
  return [
    ...(before ? [`Before treatment: ${before}.`] : []),
    ...readRows(facts, 'treatments').flatMap((row, index) => {
      const phrase = treatmentPhrase(row);
      return phrase ? [`Treatment ${index + 1}: ${phrase}.`] : [];
    }),
    ...readRows(facts, 'reassessments').flatMap((row) => {
      const phrase = assessmentPhrase(readAssessment(row));
      return phrase ? [`Reassessment: ${phrase}.`] : [];
    }),
    ...(after || response
      ? [[after ? `After treatment: ${after}.` : '', response ?? ''].filter(Boolean).join(' ')]
      : []),
    ...(facts.deviceTeaching ? [`Device teaching: ${facts.deviceTeaching}.`] : []),
  ];
}

/** The last treatment's end time, for the Exam-page line. */
export function lastTreatmentEnd(facts: StructuredFacts): string | undefined {
  const ends = readRows(facts, 'treatments')
    .map((row) => row.stop)
    .filter((stop) => clockMinutes(stop) !== undefined);
  if (!ends.length) return undefined;
  return clock12(ends.reduce((latest, stop) => (clockMinutes(stop)! > clockMinutes(latest)! ? stop : latest)));
}

/** "Post nebulizer treatment (7:15 PM): SpO2 96% on room air; …; mild work of breathing. Response: improved." */
export function postNebulizerLungsComment(facts: StructuredFacts): string | undefined {
  const after = readAssessment(facts, AFTER_ASSESSMENT);
  const findings = assessmentPhrase({ ...after, hr: undefined, rr: undefined, peakFlow: undefined });
  if (!findings) return undefined;
  const time = lastTreatmentEnd(facts);
  const response = facts.response ? ` Response: ${facts.response}.` : '';
  return `${POST_NEBULIZER_LUNGS_COMMENT_PREFIX}${time ? ` (${time})` : ''}: ${findings}.${response}`;
}

/**
 * Keeps whatever the provider wrote and replaces only the exact line this procedure added at its last save. A line
 * typed or edited by hand, or added by another nebulizer procedure, stays.
 */
export function mergeLungsComment(
  existing: string | undefined,
  previousLine: string | undefined,
  line: string | undefined
): string | undefined {
  const kept = (existing ?? '')
    .split('\n')
    .filter((item) => previousLine === undefined || item.trim() !== previousLine)
    .join('\n')
    .trim();
  const merged = [kept, line ?? ''].filter(Boolean).join('\n');
  return merged || undefined;
}

/** Reminders about the documented times and findings; the form shows them and they never block saving. */
export function nebulizerReminders(facts: StructuredFacts): string[] {
  const treatments = readRows(facts, 'treatments');
  const reminders: string[] = [];
  const spans: { index: number; start: number; stop: number }[] = [];
  for (const [index, row] of treatments.entries()) {
    const start = clockMinutes(row.start);
    const stop = clockMinutes(row.stop);
    if (start === undefined || stop === undefined) continue;
    if (stop < start) reminders.push(`Treatment ${index + 1} ends before it starts.`);
    else spans.push({ index: index + 1, start, stop });
  }
  for (const [i, a] of spans.entries())
    for (const b of spans.slice(i + 1))
      if (a.start < b.stop && b.start < a.stop) reminders.push(`Treatments ${a.index} and ${b.index} overlap.`);
  // For acute obstruction the coding panel already lists the missing after-treatment findings.
  if (
    facts.context !== NEBULIZER_CONTEXT.AcuteObstruction &&
    treatments.some((row) => treatmentMinutes(row) !== undefined || row.medication) &&
    assessmentGaps(readAssessment(facts, AFTER_ASSESSMENT)).length
  )
    reminders.push('The after-treatment assessment is missing.');
  return reminders;
}

/** What to reassess for the linked medication; other medications get no instruction (OTR-4017 req. 4). */
export function reassessInstruction(medications: readonly string[]): string | undefined {
  const names = medications.map((name) => name.toLowerCase());
  if (names.some((name) => name.includes('albuterol')))
    return 'Post-procedure: Reassess lungs. Auscultate for air movement, wheezing and crackles. Monitor for retractions and respiratory distress.';
  if (names.some((name) => name.includes('racemic') || name.includes('epinephrine')))
    return 'Post-procedure: Reassess for stridor at rest and respiratory distress. Monitor for rebound stridor before discharge.';
  return undefined;
}

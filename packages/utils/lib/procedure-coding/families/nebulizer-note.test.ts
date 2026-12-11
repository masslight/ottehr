import { describe, expect, it } from 'vitest';
import { suggestedCodes } from '../cpt';
import { suggestCode } from '../evaluate';
import { formatStructuredFacts } from '../format';
import { StructuredFacts } from '../structured-fields';
import { nebulizerFamily } from './nebulizer';
import {
  clock12,
  clockRange12,
  mergeLungsComment,
  nebulizerNoteLines,
  nebulizerReminders,
  postNebulizerLungsComment,
  reassessInstruction,
} from './nebulizer-note';

/** The worked example from OTR-4017 requirement 12. */
const VISIT: StructuredFacts = {
  context: 'acute obstruction',
  count: 1,
  beforeHr: 112,
  beforeRr: 28,
  beforeSpo2: 91,
  beforeOxygen: 'room air',
  beforeBreathSounds: ['expiratory wheezes'],
  beforeWorkOfBreathing: 'moderately increased (retractions)',
  treatments: [
    {
      medicationOrderId: 'order-1',
      medication: 'albuterol 2.5 mg / ipratropium 0.5 mg',
      device: 'mask',
      driver: 'oxygen',
      flow: 8,
      start: '19:05',
      stop: '19:15',
    },
  ],
  afterHr: 118,
  afterRr: 20,
  afterSpo2: 96,
  afterOxygen: 'room air',
  afterBreathSounds: ['expiratory wheezes'],
  afterWorkOfBreathing: 'mildly increased',
  response: 'improved',
  sideEffects: ['tremor'],
};

describe('nebulizer note sentences', () => {
  it('writes the before, treatment and after sentences the way the note shows them', () => {
    expect(nebulizerNoteLines(VISIT)).toEqual([
      'Before treatment: HR 112 bpm, RR 28/min, SpO2 91% on room air; expiratory wheezes; moderately increased (retractions) work of breathing.',
      'Treatment 1: albuterol 2.5 mg / ipratropium 0.5 mg via mask, oxygen at 8 L/min, 7:05–7:15 PM.',
      'After treatment: HR 118 bpm, RR 20/min, SpO2 96% on room air; expiratory wheezes; mildly increased work of breathing. Response: improved. Side effects: tremor.',
    ]);
  });

  it('adds oxygen flow, peak flow, reassessments and device teaching when they are documented', () => {
    expect(
      nebulizerNoteLines({
        beforeSpo2: 88,
        beforeOxygen: 'oxygen',
        beforeO2Flow: 2,
        beforePeakFlow: 250,
        treatments: [{ medication: 'albuterol 2.5 mg', start: '11:50', stop: '12:10' }],
        reassessments: [{ spo2: 93, oxygen: 'room air', breathSounds: ['crackles', 'rhonchi'] }],
        deviceTeaching: 'MDI with spacer',
      })
    ).toEqual([
      'Before treatment: SpO2 88% on oxygen at 2 L/min; peak flow 250 L/min.',
      'Treatment 1: albuterol 2.5 mg, 11:50 AM–12:10 PM.',
      'Reassessment: SpO2 93% on room air; crackles, rhonchi.',
      'Device teaching: MDI with spacer.',
    ]);
  });

  it('replaces the generic answer list in the visit note and keeps the coding questions', () => {
    const text = formatStructuredFacts({ ...VISIT, count: 2 }, nebulizerFamily.procedureNames[0]);
    expect(text.split('\n')).toEqual([
      'Treatment context: acute obstruction',
      'Episodes of care: 2',
      ...nebulizerNoteLines(VISIT),
    ]);
    expect(text).not.toContain('order-1');
  });

  it('formats clock answers as local 12-hour times', () => {
    expect(clock12('00:05')).toBe('12:05 AM');
    expect(clock12('12:00')).toBe('12:00 PM');
    expect(clock12('7:5')).toBeUndefined();
    expect(clockRange12('19:05', undefined)).toBe('7:05 PM');
  });
});

describe('the Exam-page line (OTR-4017 requirement 14)', () => {
  it('builds the line from the after-treatment findings and the last treatment end', () => {
    expect(postNebulizerLungsComment(VISIT)).toBe(
      'Post nebulizer treatment (7:15 PM): SpO2 96% on room air; expiratory wheezes; mildly increased work of breathing. Response: improved.'
    );
    expect(
      postNebulizerLungsComment({
        ...VISIT,
        afterSpo2: undefined,
        afterBreathSounds: [],
        afterWorkOfBreathing: undefined,
      })
    ).toBeUndefined();
  });

  it('keeps the provider’s own comment and replaces only the line it wrote at its last save', () => {
    const line = postNebulizerLungsComment(VISIT)!;
    const earlier = 'Post nebulizer treatment (6:40 PM): SpO2 90%.';
    expect(mergeLungsComment('Decreased air entry at the right base.', undefined, line)).toBe(
      `Decreased air entry at the right base.\n${line}`
    );
    expect(mergeLungsComment(`Decreased air entry.\n${earlier}`, earlier, line)).toBe(`Decreased air entry.\n${line}`);
    expect(mergeLungsComment(earlier, earlier, undefined)).toBeUndefined();
    expect(mergeLungsComment(undefined, undefined, line)).toBe(line);
  });

  it('never deletes a line typed or edited on the Exam page, or one added by another nebulizer procedure', () => {
    const line = postNebulizerLungsComment(VISIT)!;
    const typed = 'Expiratory wheezes bilaterally.\nPost nebulizer treatment wheezing much improved, good air entry.';
    expect(mergeLungsComment(typed, undefined, undefined)).toBe(typed);
    expect(mergeLungsComment(typed, 'Post nebulizer treatment (6:40 PM): SpO2 90%.', line)).toBe(`${typed}\n${line}`);
    const edited = 'Post nebulizer treatment (6:40 PM): SpO2 90%. Edited by hand.';
    expect(mergeLungsComment(edited, 'Post nebulizer treatment (6:40 PM): SpO2 90%.', line)).toBe(`${edited}\n${line}`);
  });
});

describe('reminders that never block saving (OTR-4017 requirement 9)', () => {
  it('names reversed and overlapping treatment times', () => {
    expect(
      nebulizerReminders({
        context: 'acute obstruction',
        treatments: [
          { start: '19:00', stop: '18:50' },
          { start: '19:00', stop: '19:15' },
          { start: '19:10', stop: '19:25' },
        ],
      })
    ).toEqual(['Treatment 1 ends before it starts.', 'Treatments 2 and 3 overlap.']);
  });

  it('asks for the after-treatment assessment when the context does not already require it', () => {
    const sputum = {
      context: 'sputum induction',
      treatments: [{ medication: 'saline', start: '10:00', stop: '10:15' }],
    };
    expect(nebulizerReminders(sputum)).toEqual(['The after-treatment assessment is missing.']);
    expect(nebulizerReminders({ ...sputum, context: 'acute obstruction' })).toEqual([]);
    expect(
      nebulizerReminders({ ...sputum, afterSpo2: 97, afterBreathSounds: ['clear'], afterWorkOfBreathing: 'normal' })
    ).toEqual([]);
  });
});

describe('what to reassess for the linked medication (OTR-4017 requirement 4)', () => {
  it('matches albuterol, ipratropium-albuterol and racemic epinephrine, and nothing else', () => {
    expect(reassessInstruction(['Albuterol 2.5 mg'])).toMatch(/^Post-procedure: Reassess lungs\./);
    expect(reassessInstruction(['Ipratropium 0.5 mg / albuterol 3 mg'])).toMatch(/^Post-procedure: Reassess lungs\./);
    expect(reassessInstruction(['Racemic epinephrine 2.25%'])).toMatch(/rebound stridor/);
    expect(reassessInstruction(['Hypertonic saline 3%'])).toBeUndefined();
    expect(reassessInstruction([])).toBeUndefined();
  });
});

describe('nebulizer notes saved on develop before the treatment sentences', () => {
  const evaluate = (structuredFacts: StructuredFacts | undefined): ReturnType<typeof suggestCode> =>
    suggestCode({
      procedureType: 'Nebulizer Treatment',
      structuredFacts,
      context: { completeDay: true, otherProcedures: [] },
    });

  it('still suggests 94640 from the saved episodes', () => {
    expect(suggestedCodes(evaluate({ context: 'acute obstruction', overHour: false, count: 1 }))).toMatchObject([
      { code: '94640', units: 1 },
    ]);
    expect(
      suggestedCodes(evaluate({ context: 'acute obstruction', overHour: false, count: 2 })).map((line) => [
        line.code,
        line.modifiers,
      ])
    ).toEqual([
      ['94640', []],
      ['94640', ['76']],
    ]);
  });

  it('still asks a note started on this release for its treatments', () => {
    expect(suggestedCodes(evaluate({ context: 'acute obstruction', count: 1, treatments: [{}] }))).toEqual([]);
  });
});

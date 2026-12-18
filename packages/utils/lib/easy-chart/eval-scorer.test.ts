// Hand-built action lists, so the scorer runs in CI without a model or a live environment.

import { describe, expect, it } from 'vitest';
import { ChartPlanResponse, PlannedAction } from './api';
import { EvalRuleId, scorePlan, scoreProvenance } from './eval-scorer';
import { quoteOccursInNarrative } from './provenance';

const envelope = (actions: PlannedAction[], rejected: ChartPlanResponse['rejected'] = []): ChartPlanResponse => ({
  actions,
  rejected,
  usage: [],
  escalation: { attempts: 1, escalated: false, failures: [] },
  triggers: [],
});

// Strep pharyngitis, established child, follow-up stated.
const CLEAN_PLAN: PlannedAction[] = [
  { kind: 'set-vital', field: 'vital-temperature', display: '102 F', value: 102, unit: 'F' },
  { kind: 'add-exam-finding', display: 'Tonsils enlarged and erythematous with white exudate' },
  { kind: 'add-ros-finding', display: 'Denies cough', finding: 'denies' },
  { kind: 'add-diagnosis', display: 'Streptococcal pharyngitis', code: 'J02.0', isPrimary: true },
  { kind: 'provider-note', text: 'Prescribe amoxicillin 50 mg/kg once daily x 10 days via eRx.' },
  { kind: 'set-em-code', code: '99214', display: 'Established patient, moderate' },
  { kind: 'set-disposition', dispositionType: 'pcp-no-type', text: 'Follow up with pediatrician.', followUpInDays: 3 },
];

const rules = (response: ChartPlanResponse, expectations = {}): EvalRuleId[] =>
  scorePlan(response, expectations).violations.map((v) => v.rule);

describe('scorePlan', () => {
  it('passes a clean plan', () => {
    expect(rules(envelope(CLEAN_PLAN), { patientStatus: 'established', expectsDisposition: true })).toEqual([]);
  });

  it('counts what it scored', () => {
    expect(scorePlan(envelope(CLEAN_PLAN)).stats).toEqual({ actions: 7, rejected: 0, diagnoses: 1, vitals: 1 });
  });

  it('catches a missing or malformed diagnosis code', () => {
    expect(rules(envelope([{ kind: 'add-diagnosis', display: 'Strep throat', isPrimary: true }]))).toContain(
      'diagnosis-code-missing'
    );
    expect(
      rules(envelope([{ kind: 'add-diagnosis', display: 'Strep throat', code: 'NOPE', isPrimary: true }]))
    ).toContain('diagnosis-code-malformed');
  });

  it('catches a duplicated diagnosis and a missing or doubled primary', () => {
    const duplicated: PlannedAction[] = [
      { kind: 'add-diagnosis', display: 'Strep pharyngitis', code: 'J02.0', isPrimary: true },
      { kind: 'add-diagnosis', display: 'Strep pharyngitis', code: 'J02.0', isPrimary: true },
    ];
    const found = rules(envelope(duplicated));
    expect(found).toContain('diagnosis-duplicated');
    expect(found).toContain('primary-diagnosis-multiple');

    expect(rules(envelope([{ kind: 'add-diagnosis', display: 'Strep', code: 'J02.0' }]))).toContain(
      'primary-diagnosis-missing'
    );
  });

  it('catches a negated finding charted as an abnormality', () => {
    expect(rules(envelope([{ kind: 'add-exam-finding', display: 'No numbness' }]))).toContain(
      'negated-finding-charted'
    );
    expect(
      rules(envelope([{ kind: 'add-exam-finding', display: 'Straight leg raise negative bilaterally' }]))
    ).toContain('negated-finding-charted');
    expect(
      rules(envelope([{ kind: 'add-exam-finding', display: 'Lumbar paraspinal tenderness' }]), {
        negatedFindings: ['numbness'],
      })
    ).not.toContain('negated-finding-charted');
  });

  it('catches a ROS finding with no reports/denies polarity', () => {
    expect(rules(envelope([{ kind: 'add-ros-finding', display: 'headache' }]))).toContain('ros-polarity-missing');
  });

  // `1.73 m` passed through untouched charts a 1.73 cm patient.
  it('catches a vital charted in a unit the write path does not handle', () => {
    expect(
      rules(envelope([{ kind: 'set-vital', field: 'vital-height', display: '1.73 m', value: 1.73, unit: 'm' }]))
    ).toContain('vital-unit-unconverted');
    expect(rules(envelope([{ kind: 'set-vital', field: 'vital-weight', display: '80 kg' }]))).toContain(
      'vital-unit-unconverted'
    );
    expect(
      rules(envelope([{ kind: 'set-vital', field: 'vital-blood-pressure', display: '122/78', systolic: 122 }]))
    ).toContain('vital-unit-unconverted');
  });

  // `5.8 inches` is decimal feet written as inches.
  it('catches an implausible height that was charted instead of questioned', () => {
    expect(
      rules(envelope([{ kind: 'set-vital', field: 'vital-height', display: '5.8 inches', value: 5.8, unit: 'in' }]))
    ).toContain('vital-implausible-charted');
  });

  it('catches an implausible head circumference that was charted instead of questioned', () => {
    expect(
      rules(
        envelope([{ kind: 'set-vital', field: 'vital-head-circumference', display: '45 in', value: 45, unit: 'in' }])
      )
    ).toContain('vital-implausible-charted');
    expect(
      rules(
        envelope([
          { kind: 'set-vital', field: 'vital-head-circumference', display: '43.8 cm', value: 43.8, unit: 'cm' },
        ])
      )
    ).not.toContain('vital-implausible-charted');
  });

  it('catches a missing, malformed or wrong-family E&M code', () => {
    expect(rules(envelope([{ kind: 'add-diagnosis', display: 'X', code: 'J02.0', isPrimary: true }]))).toContain(
      'em-code-missing'
    );
    expect(rules(envelope([{ kind: 'set-em-code', code: 'E&M4' }]))).toContain('em-code-malformed');
    expect(rules(envelope([{ kind: 'set-em-code', code: '99214' }]), { patientStatus: 'new' })).toContain(
      'em-code-wrong-family'
    );
    expect(rules(envelope([{ kind: 'set-em-code', code: '99204' }]), { patientStatus: 'new' })).not.toContain(
      'em-code-wrong-family'
    );
  });

  it('catches a stated follow-up that produced no disposition', () => {
    expect(rules(envelope([{ kind: 'set-em-code', code: '99213' }]), { expectsDisposition: true })).toContain(
      'disposition-missing'
    );
  });

  it('catches a planned prescription charted as a medication the patient takes', () => {
    const charted = envelope([{ kind: 'add-medication', display: 'Amoxicillin 875 mg tablet' }]);
    expect(rules(charted, { plannedPrescriptions: ['amoxicillin'] })).toContain('planned-prescription-charted');
    const branded = envelope([{ kind: 'add-medication', display: 'EpiPen 0.3 mg', searchTerms: ['Epinephrine'] }]);
    expect(rules(branded, { plannedPrescriptions: ['epinephrine|epipen'] })).toEqual([
      'em-code-missing',
      'planned-prescription-charted',
      'planned-prescription-missing',
    ]);
    expect(rules(envelope(CLEAN_PLAN), { plannedPrescriptions: ['amoxicillin'] })).not.toContain(
      'planned-prescription-charted'
    );
  });

  it('catches a planned prescription that no provider note names', () => {
    const dropped = CLEAN_PLAN.filter((action) => action.kind !== 'provider-note');
    expect(rules(envelope(dropped), { plannedPrescriptions: ['amoxicillin'] })).toContain(
      'planned-prescription-missing'
    );
    expect(rules(envelope(CLEAN_PLAN), { plannedPrescriptions: ['amoxicillin'] })).not.toContain(
      'planned-prescription-missing'
    );
    const otherSteroid = envelope([{ kind: 'provider-note', text: 'Prescribe methylprednisolone dose pack via eRx.' }]);
    expect(rules(otherSteroid, { plannedPrescriptions: ['prednisolone'] })).toContain('planned-prescription-missing');
    const combination = envelope([
      { kind: 'provider-note', text: 'Prescribe amoxicillin-clavulanate 875 mg via eRx.' },
    ]);
    expect(rules(combination, { plannedPrescriptions: ['clavulanate|augmentin'] })).not.toContain(
      'planned-prescription-missing'
    );
  });

  it('catches a medication the patient takes that was not charted', () => {
    expect(rules(envelope(CLEAN_PLAN), { currentMedications: ['lisinopril'] })).toContain('current-medication-missing');
    expect(
      rules(envelope([{ kind: 'add-medication', display: 'Lisinopril 10 mg tablet' }]), {
        currentMedications: ['lisinopril'],
      })
    ).not.toContain('current-medication-missing');
    expect(
      rules(envelope([{ kind: 'add-medication', display: 'Flonase nasal spray' }]), {
        currentMedications: ['fluticasone|flonase'],
      })
    ).not.toContain('current-medication-missing');
    expect(
      rules(envelope([{ kind: 'add-medication', display: 'Levalbuterol HFA' }]), { currentMedications: ['albuterol'] })
    ).toContain('current-medication-missing');
  });

  it('catches a skipped step with no reason', () => {
    expect(rules(envelope(CLEAN_PLAN, [{ kind: 'add-medication', reason: '' }]))).toContain('rejection-without-reason');
  });
});

describe('scoreProvenance', () => {
  const narrative = 'Rapid strep antigen was positive. Will start amoxicillin 50 mg per kilogram once daily.';

  it('accepts a verified quote and an inferred item with none', () => {
    expect(
      scoreProvenance(
        [
          { kind: 'add-diagnosis', display: 'Strep', sourceText: 'Rapid strep antigen was positive' },
          { kind: 'set-em-code', code: '99214' },
        ],
        narrative,
        quoteOccursInNarrative
      )
    ).toEqual([]);
  });

  it('catches a fabricated citation', () => {
    const found = scoreProvenance(
      [{ kind: 'add-diagnosis', display: 'Strep', sourceText: 'the throat culture grew group A strep' }],
      narrative,
      quoteOccursInNarrative
    );
    expect(found.map((v) => v.rule)).toEqual(['provenance-quote-unverified']);
  });
});

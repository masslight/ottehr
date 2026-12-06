import { ProcedurePageState } from 'utils/lib/types/api/procedures.types';
import { describe, expect, it } from 'vitest';
import { applyProcedureQuickPick, buildProcedureQuickPick, mergeProcedureCptCodes } from './procedureQuickPick';

describe('procedure quick pick data transformations', () => {
  it('saves and applies "performed by" along with "documented by"', () => {
    const source = { performerType: 'Both', documentedBy: 'Provider' } as Parameters<typeof buildProcedureQuickPick>[0];
    const saved = buildProcedureQuickPick(source, 'EKG – normal', 'EKG', [{ name: 'EKG', code: 'ekg' }]);
    expect(saved).toMatchObject({ performerType: 'Both', documentedBy: 'Provider' });

    const target = {} as Parameters<typeof applyProcedureQuickPick>[0];
    applyProcedureQuickPick(target, { id: 'qp-1', ...saved }, 'EKG');
    expect(target).toMatchObject({ performerType: 'Both', documentedBy: 'Provider' });
  });

  it('fills the interpretation from an EKG quick pick and keeps the numbers and comparison already typed', () => {
    const target: ProcedurePageState = {
      structuredFacts: { rate: 72, qt: 380, qtc: 416, qtcMethod: 'Bazett', comparison: 'no significant change' },
    };
    applyProcedureQuickPick(
      target,
      {
        name: 'EKG – normal',
        procedureType: 'ekg',
        structuredFacts: { rhythm: 'sinus rhythm', conduction: ['normal'], impression: 'normal EKG', axis: undefined },
      },
      'EKG'
    );
    expect(target.structuredFacts).toEqual({
      rate: 72,
      qt: 380,
      qtc: 416,
      qtcMethod: 'Bazett',
      comparison: 'no significant change',
      rhythm: 'sinus rhythm',
      conduction: ['normal'],
      impression: 'normal EKG',
    });
  });

  it("saves an EKG quick pick without this patient's measurements", () => {
    const saved = buildProcedureQuickPick(
      {
        structuredFacts: {
          component: 'tracing and report',
          rate: 72,
          pr: 160,
          qrs: 88,
          qt: 380,
          qtc: 416,
          qtcMethod: 'Bazett',
          axisDegrees: 45,
          rhythm: 'sinus rhythm',
          conduction: ['normal'],
          comparison: undefined,
        },
      },
      'EKG – normal',
      'EKG',
      [{ name: 'EKG', code: 'ekg' }]
    );
    expect(saved.structuredFacts).toEqual({
      component: 'tracing and report',
      rhythm: 'sinus rhythm',
      conduction: ['normal'],
    });
    const laceration = buildProcedureQuickPick(
      { structuredFacts: { rate: 1, closure: 'simple' } },
      'Laceration',
      'Laceration Repair (Wound Closure)',
      undefined
    );
    expect(laceration.structuredFacts).toEqual({ rate: 1, closure: 'simple' });
  });
  it('keeps saved CPTs as selections without using them to route the family', () => {
    const target: ProcedurePageState = {};
    applyProcedureQuickPick(
      target,
      {
        name: 'Unknown procedure',
        cptCodes: [{ code: '12001', display: 'Laceration repair' }],
        infusionStartTime: '09:00',
        infusionStopTime: '10:00',
      },
      'Unknown procedure'
    );
    expect(target.cptCodes?.[0].code).toBe('12001');
    expect(target.infusionStartTime).toBe('09:00');
  });
  it('applies the structured fields used by the selected family', () => {
    const target: ProcedurePageState = {};

    applyProcedureQuickPick(
      target,
      {
        name: 'Laceration',
        lengthCm: 3.2,
        repairDepth: 'subcutaneous-layered',
        infusionStartTime: '14:05',
        infusionStopTime: '14:47',
      },
      'Laceration Repair (Wound Closure)'
    );

    expect(target).toMatchObject({ lengthCm: 3.2, repairDepth: 'subcutaneous-layered' });
    expect(target.infusionStartTime).toBeUndefined();
    expect(target.infusionStopTime).toBeUndefined();
  });

  it('clears structured values that do not belong to the next family', () => {
    const target: ProcedurePageState = { lengthCm: 3.2, repairDepth: 'subcutaneous-layered' };

    applyProcedureQuickPick(
      target,
      {
        name: 'Infusion',
        infusionStartTime: '14:05',
        infusionStopTime: '14:47',
      },
      'IV Fluid Administration'
    );

    expect(target).toMatchObject({ infusionStartTime: '14:05', infusionStopTime: '14:47' });
    expect(target.lengthCm).toBeUndefined();
    expect(target.repairDepth).toBeUndefined();
  });

  it('updates units on an existing CPT code without duplicating it', () => {
    const target: ProcedurePageState = {
      cptCodes: [{ resourceId: 'existing', code: '13133', display: 'Each additional 5cm', billableUnits: 1 }],
    };

    applyProcedureQuickPick(
      target,
      { name: 'Add-on units', cptCodes: [{ code: '13133', display: 'Each additional 5cm', billableUnits: 2 }] },
      undefined
    );

    expect(target.cptCodes).toEqual([
      { resourceId: 'existing', code: '13133', display: 'Each additional 5cm', billableUnits: 2 },
    ]);
  });

  it('adds every entry from a compound recommendation', () => {
    expect(
      mergeProcedureCptCodes(undefined, [
        { code: '13132', display: 'Complex repair, initial length' },
        { code: '13133', display: 'Each additional 5 cm', billableUnits: 2 },
      ])
    ).toEqual([
      { code: '13132', display: 'Complex repair, initial length' },
      { code: '13133', display: 'Each additional 5 cm', billableUnits: 2 },
    ]);
  });

  it('builds the persisted quick pick from the current procedure state', () => {
    const quickPick = buildProcedureQuickPick(
      {
        cptCodes: [{ code: '13133', display: 'Each additional 5cm', billableUnits: 2 }],
        lengthCm: 2.5,
        repairDepth: 'superficial-single',
        infusionStartTime: '09:00',
        infusionStopTime: '09:45',
        suppliesUsed: ['Other'],
        otherSuppliesUsed: ' custom dressing ',
      },
      '  Procedure preset  ',
      'Laceration Repair (Wound Closure)',
      [{ name: 'Laceration Repair (Wound Closure)', code: 'laceration-repair' }]
    );

    expect(quickPick).toMatchObject({
      name: 'Procedure preset',
      procedureType: 'laceration-repair',
      cptCodes: [{ code: '13133', display: 'Each additional 5cm', billableUnits: 2 }],
      lengthCm: 2.5,
      repairDepth: 'superficial-single',
      infusionStartTime: '09:00',
      infusionStopTime: '09:45',
      suppliesUsed: [],
      otherSuppliesUsed: 'custom dressing',
    });
  });

  it('keeps a nebulizer quick pick to the device, driver and flow of each treatment', () => {
    const saved = buildProcedureQuickPick(
      {
        structuredFacts: {
          context: 'acute obstruction',
          count: 1,
          beforeSpo2: 91,
          beforeBreathSounds: ['expiratory wheezes'],
          treatments: [
            {
              medicationOrderId: 'order-1',
              medication: 'albuterol 2.5 mg',
              device: 'mask',
              driver: 'oxygen',
              flow: 8,
              start: '19:05',
              stop: '19:15',
            },
          ],
          reassessments: [{ spo2: 93 }],
          afterSpo2: 96,
          response: 'improved',
          sideEffects: ['tremor'],
          deviceTeaching: 'MDI with spacer',
        },
      },
      'Albuterol neb',
      'Nebulizer Treatment',
      undefined
    );
    expect(saved.structuredFacts).toEqual({
      context: 'acute obstruction',
      count: 1,
      treatments: [{ device: 'mask', driver: 'oxygen', flow: 8 }],
      deviceTeaching: 'MDI with spacer',
    });

    // Applying it fills the treatment already on the form without touching its linked medication.
    const target: ProcedurePageState = {
      structuredFacts: {
        treatments: [{ medicationOrderId: 'order-2', medication: 'ipratropium 0.5 mg / albuterol 3 mg' }],
      },
    };
    applyProcedureQuickPick(target, { name: 'Albuterol neb', ...saved }, 'Nebulizer Treatment');
    expect(target.structuredFacts?.treatments).toEqual([
      {
        medicationOrderId: 'order-2',
        medication: 'ipratropium 0.5 mg / albuterol 3 mg',
        device: 'mask',
        driver: 'oxygen',
        flow: 8,
      },
    ]);
  });
});

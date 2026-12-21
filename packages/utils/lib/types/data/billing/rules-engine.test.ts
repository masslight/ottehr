import { describe, expect, it } from 'vitest';
import {
  ADD_SERVICE_LINE_FIELDS,
  addServiceLineFieldProblem,
  collectApplyTagNames,
  collectSetNioIds,
  collectSetResourceRefs,
  getFieldDef,
  getServiceLinePropertyDef,
  MAX_REGEX_PATTERN_LENGTH,
  PATIENT_COVERAGE_FIELD_ID,
  ruleConditionValueProblem,
  RuleFieldDef,
  ruleReferencesPatientCoverage,
  ruleUsesChargeMasterPrices,
  serviceLineMatchValueProblem,
  serviceLineSetValueProblem,
  setFieldValueProblem,
  validateRuleFieldReferences,
} from './rules-engine.field-catalog';
import {
  AddServiceLineInputSchema,
  BillingRule,
  effectiveDiagnosisMode,
  RuleActionSchema,
  RunBillingRulesEngineInputSchema,
  SaveBillingRulesInputSchema,
} from './rules-engine.schemas';
import { HOLD_TAG_NAME } from './system-tags';

// Schema-layer tests only: the engine's evaluator/serialization are backend code and are tested in
// packages/zambdas/test/unit/billing/rules-engine.test.ts.

describe('applyTag canonicalization', () => {
  it('normalizes case/whitespace variants of the Hold tag to the exact name', () => {
    expect(RuleActionSchema.parse({ type: 'applyTag', tag: '  hold ' })).toEqual({
      type: 'applyTag',
      tag: HOLD_TAG_NAME,
    });
    expect(RuleActionSchema.parse({ type: 'applyTag', tag: 'HOLD' })).toEqual({ type: 'applyTag', tag: HOLD_TAG_NAME });
    expect(RuleActionSchema.parse({ type: 'applyTag', tag: ' VIP ' })).toEqual({ type: 'applyTag', tag: 'VIP' });
  });
});

describe('copyMemberIdToGroupNumber action schema', () => {
  it('parses the action for every insurance position and rejects a missing or unknown one', () => {
    for (const insurance of ['primary', 'secondary', 'tertiary', 'quaternary']) {
      const action = { type: 'copyMemberIdToGroupNumber', insurance };
      expect(RuleActionSchema.parse(action)).toEqual(action);
    }
    expect(RuleActionSchema.safeParse({ type: 'copyMemberIdToGroupNumber' }).success).toBe(false);
    expect(RuleActionSchema.safeParse({ type: 'copyMemberIdToGroupNumber', insurance: 'fifth' }).success).toBe(false);
  });
});

describe('service line action schemas', () => {
  it('parses updateServiceLines and removeServiceLines actions', () => {
    const update = {
      type: 'updateServiceLines',
      match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
      set: { property: 'cptCode', value: '99214' },
    };
    expect(RuleActionSchema.parse(update)).toEqual(update);

    const addModifier = {
      type: 'updateServiceLines',
      match: { type: 'all' },
      set: { property: 'modifiers', value: '25', operation: 'add' },
    };
    expect(RuleActionSchema.parse(addModifier)).toEqual(addModifier);

    const removeAll = { type: 'removeServiceLines', match: { type: 'all' } };
    expect(RuleActionSchema.parse(removeAll)).toEqual(removeAll);
  });

  it('parses applyChargeMasterPrices actions with all/field matches, requiring the match', () => {
    const priceAll = { type: 'applyChargeMasterPrices', match: { type: 'all' } };
    expect(RuleActionSchema.parse(priceAll)).toEqual(priceAll);

    const priceOne = {
      type: 'applyChargeMasterPrices',
      match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
    };
    expect(RuleActionSchema.parse(priceOne)).toEqual(priceOne);

    expect(RuleActionSchema.safeParse({ type: 'applyChargeMasterPrices' }).success).toBe(false);
  });

  it('rejects malformed matches and unknown operations', () => {
    expect(
      RuleActionSchema.safeParse({
        type: 'updateServiceLines',
        match: { type: 'field', property: '', operator: 'eq', value: 'x' },
        set: { property: 'cptCode', value: '99214' },
      }).success
    ).toBe(false);
    expect(
      RuleActionSchema.safeParse({
        type: 'updateServiceLines',
        match: { type: 'all' },
        set: { property: 'modifiers', value: '25', operation: 'append' },
      }).success
    ).toBe(false);
    expect(RuleActionSchema.safeParse({ type: 'removeServiceLines' }).success).toBe(false);
  });

  it('parses updateServiceLines set values as a literal date or a derived date source', () => {
    const literal = {
      type: 'updateServiceLines',
      match: { type: 'all' },
      set: { property: 'serviceDate', value: '2026-02-02' },
    };
    expect(RuleActionSchema.parse(literal)).toEqual(literal);

    const firstLine = {
      type: 'updateServiceLines',
      match: { type: 'all' },
      set: { property: 'serviceDate', value: { source: 'firstServiceLineDate' } },
    };
    expect(RuleActionSchema.parse(firstLine)).toEqual(firstLine);

    expect(
      RuleActionSchema.safeParse({
        type: 'updateServiceLines',
        match: { type: 'all' },
        set: { property: 'serviceDate', value: { source: 'bogus' } },
      }).success
    ).toBe(false);
  });
});

describe('addServiceLine action schema', () => {
  it('the add-line field list matches the schema keys', () => {
    const schemaKeys = Object.keys(AddServiceLineInputSchema.shape).sort();
    const fieldIds = ADD_SERVICE_LINE_FIELDS.map((field) => field.id).sort();
    expect(fieldIds).toEqual(schemaKeys);
  });

  it('parses full and minimal lines, rejecting missing required fields', () => {
    const full = {
      type: 'addServiceLine',
      line: {
        cptCode: '87880',
        modifiers: 'QW, 59',
        units: '2',
        charges: '45.25',
        placeOfService: '11',
        serviceDate: '2026-02-02',
        diagnosisPointers: '1,2',
      },
    };
    expect(RuleActionSchema.parse(full)).toEqual(full);

    const minimal = { type: 'addServiceLine', line: { cptCode: '99050', charges: '30' } };
    expect(RuleActionSchema.parse(minimal)).toEqual(minimal);

    expect(RuleActionSchema.safeParse({ type: 'addServiceLine', line: { charges: '30' } }).success).toBe(false);
    expect(RuleActionSchema.safeParse({ type: 'addServiceLine', line: { cptCode: '99050' } }).success).toBe(false);
  });

  it('parses a derived date source for serviceDate, rejecting an unknown source', () => {
    const firstLine = {
      type: 'addServiceLine',
      line: { cptCode: '99050', charges: '30', serviceDate: { source: 'firstServiceLineDate' } },
    };
    expect(RuleActionSchema.parse(firstLine)).toEqual(firstLine);

    expect(
      RuleActionSchema.safeParse({
        type: 'addServiceLine',
        line: { cptCode: '99050', charges: '30', serviceDate: { source: 'bogus' } },
      }).success
    ).toBe(false);
  });

  it('parses a blank diagnosisMode (a cleared Diagnoses picker) as the default, rejecting an unknown mode', () => {
    const blank = { type: 'addServiceLine', line: { cptCode: '99050', charges: '30', diagnosisMode: '' } };
    expect(RuleActionSchema.parse(blank)).toEqual(blank);
    expect(effectiveDiagnosisMode({ diagnosisMode: '' })).toBe('primary');
    // Blank is the same as omitted, so legacy pointers still select specific diagnoses.
    expect(effectiveDiagnosisMode({ diagnosisMode: '', diagnosisPointers: '2' })).toBe('specific');

    expect(
      RuleActionSchema.safeParse({
        type: 'addServiceLine',
        line: { cptCode: '99050', charges: '30', diagnosisMode: 'bogus' },
      }).success
    ).toBe(false);
  });
});

describe('SaveBillingRulesInputSchema', () => {
  const rule = (id: string): BillingRule => ({
    id,
    name: id,
    description: '',
    enabled: true,
    conditional: { branches: [{ condition: { type: 'all' }, outcome: { type: 'noop' } }] },
  });

  it('accepts a valid ordered list', () => {
    expect(
      SaveBillingRulesInputSchema.safeParse({ engine: 'claim-submission', rules: [rule('a'), rule('b')] }).success
    ).toBe(true);
  });

  it('requires a known engine', () => {
    expect(SaveBillingRulesInputSchema.safeParse({ rules: [rule('a')] }).success).toBe(false);
    expect(
      SaveBillingRulesInputSchema.safeParse({ engine: 'patient-ar-pre-invoice', rules: [rule('a')] }).success
    ).toBe(true);
    expect(SaveBillingRulesInputSchema.safeParse({ engine: 'nope', rules: [rule('a')] }).success).toBe(false);
  });

  it('rejects duplicate rule ids', () => {
    expect(
      SaveBillingRulesInputSchema.safeParse({ engine: 'claim-submission', rules: [rule('a'), rule('a')] }).success
    ).toBe(false);
  });

  it('accepts new rules without ids — the backend assigns them on save', () => {
    const { id: _a, ...newRuleA } = rule('a');
    const { id: _b, ...newRuleB } = rule('b');
    const parsed = SaveBillingRulesInputSchema.safeParse({
      engine: 'claim-submission',
      rules: [newRuleA, newRuleB, rule('c')],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('RunBillingRulesEngineInputSchema payerClaimControlNumber', () => {
  const correction = (payerClaimControlNumber?: string): unknown => ({
    claimIds: ['claim-1'],
    submissionType: 'correction',
    submissionInsurance: 'primary',
    payerClaimControlNumber,
  });

  it('rejects a whitespace-only payer claim control number on a correction', () => {
    expect(RunBillingRulesEngineInputSchema.safeParse(correction('   ')).success).toBe(false);
  });

  it('rejects a whitespace-only payer claim control number on a void', () => {
    expect(
      RunBillingRulesEngineInputSchema.safeParse({ ...(correction('  ') as object), submissionType: 'void' }).success
    ).toBe(false);
  });

  it('trims surrounding whitespace from the payer claim control number', () => {
    expect(RunBillingRulesEngineInputSchema.parse(correction(' PCCN-1 ')).payerClaimControlNumber).toBe('PCCN-1');
  });

  it('still accepts a new submission without a payer claim control number', () => {
    expect(
      RunBillingRulesEngineInputSchema.safeParse({
        claimIds: ['claim-1'],
        submissionType: 'new',
        submissionInsurance: 'primary',
      }).success
    ).toBe(true);
  });
});

describe('rule value validation', () => {
  const field = (id: string): RuleFieldDef => {
    const def = getFieldDef(id, 'claim');
    if (!def) throw new Error(`unknown field ${id}`);
    return def;
  };

  it('validates condition values with operator awareness', () => {
    const state = field('patient.state');
    expect(ruleConditionValueProblem(state, 'eq', 'CA')).toBeUndefined();
    expect(ruleConditionValueProblem(state, 'eq', 'XX')).toContain('one of the listed options');
    expect(ruleConditionValueProblem(state, 'exists', undefined)).toBeUndefined();
    expect(ruleConditionValueProblem(state, 'in', ['CA', 'OR'])).toBeUndefined();
    expect(ruleConditionValueProblem(state, 'in', ['CA', 'XX'])).toContain('one of the listed options');
    expect(ruleConditionValueProblem(state, 'eq', '')).toBe('Value is required');
    expect(ruleConditionValueProblem(state, 'in', [])).toBe('Value is required');

    const npi = field('renderingProvider.npi');
    expect(ruleConditionValueProblem(npi, 'eq', '1234567893')).toBeUndefined();
    expect(ruleConditionValueProblem(npi, 'eq', '1234567890')).toContain('check digit');
    // Fragment operators legitimately take partial values.
    expect(ruleConditionValueProblem(npi, 'startsWith', '123')).toBeUndefined();
    expect(ruleConditionValueProblem(npi, 'startsWith', '')).toBe('Value is required');

    const dob = field('patient.birthDate');
    expect(ruleConditionValueProblem(dob, 'lt', '2008-01-01')).toBeUndefined();
    expect(ruleConditionValueProblem(dob, 'lt', '01/01/2008')).toContain('ISO date');

    const billed = field('billed');
    expect(ruleConditionValueProblem(billed, 'gt', '100.5')).toBeUndefined();
    expect(ruleConditionValueProblem(billed, 'gt', 'lots')).toContain('number');
  });

  it('validates setField values with clear-vs-required semantics', () => {
    expect(setFieldValueProblem(field('patient.state'), '')).toBeUndefined(); // clear is legal
    expect(setFieldValueProblem(field('patient.state'), 'CA')).toBeUndefined();
    expect(setFieldValueProblem(field('patient.state'), 'XX')).toContain('one of the listed options');
    expect(setFieldValueProblem(field('payerId'), '')).toBe('Value is required'); // requiredOnSet
    expect(setFieldValueProblem(field('payerId'), null)).toBe('Value is required');
    // Options marked settable: false can be compared against but not written.
    for (const prefix of ['insurance', 'secondaryInsurance', 'tertiaryInsurance', 'quaternaryInsurance']) {
      const relationship = field(`${prefix}.relationship`);
      expect(setFieldValueProblem(relationship, 'Self')).toBeUndefined();
      expect(setFieldValueProblem(relationship, 'Child')).toContain('one of the listed options');
      expect(setFieldValueProblem(relationship, '')).toBe('Value is required');
      expect(ruleConditionValueProblem(relationship, 'eq', 'Child')).toBeUndefined();
    }
    expect(setFieldValueProblem(field('billingProvider.taxId'), '12-3456789')).toContain('9 digits');
    expect(setFieldValueProblem(field('billingProvider.taxId'), '123456789')).toBeUndefined();
    expect(setFieldValueProblem(field('serviceFacility.clia'), '05D1234567')).toBeUndefined();
    expect(setFieldValueProblem(field('serviceFacility.clia'), '05d1234567')).toContain('NNDNNNNNNN');
    expect(setFieldValueProblem(field('patient.zip'), '94103')).toBeUndefined();
    expect(setFieldValueProblem(field('patient.zip'), '9410')).toContain('ZIP');
    expect(setFieldValueProblem(field('renderingProvider.taxonomy'), '207Q00000X')).toBeUndefined();
    expect(setFieldValueProblem(field('renderingProvider.taxonomy'), '207Q')).toContain('10 characters');
    expect(setFieldValueProblem(field('serviceDate'), '')).toBe('Value is required');
    expect(setFieldValueProblem(field('serviceDate'), '2026-02-02')).toBeUndefined();
  });

  it('rejects a list value under a single-value operator (stale "is one of" leftovers)', () => {
    const state = field('patient.state');
    // The evaluator would silently compare only the first entry — save-time must reject instead.
    expect(ruleConditionValueProblem(state, 'eq', ['CA', 'TX'])).toContain('single value');
    expect(ruleConditionValueProblem(state, 'in', ['CA', 'TX'])).toBeUndefined();

    const pos = getServiceLinePropertyDef('placeOfService');
    if (!pos) throw new Error('missing placeOfService def');
    expect(serviceLineMatchValueProblem(pos, 'eq', ['11', '12'])).toContain('single value');
    expect(serviceLineMatchValueProblem(pos, 'in', ['11', '12'])).toBeUndefined();
  });

  it('validates regex-operator values as patterns, not literals', () => {
    // A pattern is legitimately not one of a select field's options and not a full-format value.
    const pos = field('serviceFacility.posCode');
    expect(ruleConditionValueProblem(pos, 'matches', '^2[0-3]$')).toBeUndefined();
    expect(ruleConditionValueProblem(pos, 'eq', '^2[0-3]$')).toContain('one of the listed options');
    const npi = field('renderingProvider.npi');
    expect(ruleConditionValueProblem(npi, 'matches', '^123')).toBeUndefined();

    const cptCodes = field('cptCodes');
    expect(ruleConditionValueProblem(cptCodes, 'matches', '^9938[1-7]$')).toBeUndefined();
    expect(ruleConditionValueProblem(cptCodes, 'notMatches', '^9938[1-7]$')).toBeUndefined();
    // Uncompilable, empty, list, and oversized patterns are rejected.
    expect(ruleConditionValueProblem(cptCodes, 'matches', '9938[1-7')).toBe('Must be a valid regular expression');
    expect(ruleConditionValueProblem(cptCodes, 'matches', '')).toBe('Value is required');
    expect(ruleConditionValueProblem(cptCodes, 'matches', ['^9938', '^9939'])).toContain('single value');
    expect(ruleConditionValueProblem(cptCodes, 'matches', 'a'.repeat(MAX_REGEX_PATTERN_LENGTH + 1))).toContain(
      `${MAX_REGEX_PATTERN_LENGTH} characters`
    );

    const lineCpt = getServiceLinePropertyDef('cptCode');
    if (!lineCpt) throw new Error('missing cptCode def');
    expect(serviceLineMatchValueProblem(lineCpt, 'matches', '^9938[1-7]$')).toBeUndefined();
    expect(serviceLineMatchValueProblem(lineCpt, 'matches', '9938[1-7')).toBe('Must be a valid regular expression');
  });

  it('validates service line match and set values', () => {
    const pos = getServiceLinePropertyDef('placeOfService');
    const units = getServiceLinePropertyDef('units');
    const charges = getServiceLinePropertyDef('charges');
    const modifiers = getServiceLinePropertyDef('modifiers');
    const lineDate = getServiceLinePropertyDef('serviceDate');
    if (!pos || !units || !charges || !modifiers || !lineDate) throw new Error('missing line property defs');

    expect(serviceLineMatchValueProblem(pos, 'eq', '11')).toBeUndefined();
    expect(serviceLineMatchValueProblem(pos, 'eq', '99x')).toContain('one of the listed options');
    expect(serviceLineMatchValueProblem(modifiers, 'contains', '25')).toBeUndefined();
    expect(serviceLineMatchValueProblem(modifiers, 'contains', '')).toBe('Value is required');
    expect(serviceLineMatchValueProblem(units, 'gt', 'many')).toContain('number');

    expect(serviceLineSetValueProblem(units, undefined, '2')).toBeUndefined();
    expect(serviceLineSetValueProblem(units, undefined, '0')).toContain('positive');
    expect(serviceLineSetValueProblem(units, undefined, '')).toBe('Value is required');
    expect(serviceLineSetValueProblem(charges, undefined, '-1')).toContain('non-negative');
    expect(serviceLineSetValueProblem(pos, undefined, '')).toBeUndefined(); // clearable
    expect(serviceLineSetValueProblem(pos, undefined, '99x')).toContain('one of the listed options');
    expect(serviceLineSetValueProblem(lineDate, undefined, '')).toBe('Value is required');
    expect(serviceLineSetValueProblem(lineDate, undefined, '02/02/2026')).toContain('ISO');
    expect(serviceLineSetValueProblem(modifiers, 'add', '')).toBe('Value is required');
    expect(serviceLineSetValueProblem(modifiers, undefined, '')).toBeUndefined(); // "set" clears

    // A derived date source is only accepted on date-typed properties.
    expect(serviceLineSetValueProblem(lineDate, undefined, { source: 'firstServiceLineDate' })).toBeUndefined();
    expect(serviceLineSetValueProblem(lineDate, undefined, { source: 'bogus' } as never)).toBe('Unknown date source');
    expect(serviceLineSetValueProblem(units, undefined, { source: 'firstServiceLineDate' } as never)).toBe(
      'This property does not accept a derived value'
    );

    // A derived place-of-service source is only accepted on the placeOfService property.
    expect(serviceLineSetValueProblem(pos, undefined, { source: 'facilityPlaceOfService' })).toBeUndefined();
    expect(serviceLineSetValueProblem(pos, undefined, { source: 'bogus' } as never)).toBe(
      'Unknown place of service source'
    );
    expect(serviceLineSetValueProblem(units, undefined, { source: 'facilityPlaceOfService' } as never)).toBe(
      'This property does not accept a derived value'
    );
  });

  it('validates add-line place of service and service date formats', () => {
    expect(addServiceLineFieldProblem('placeOfService', '11')).toBeUndefined();
    expect(addServiceLineFieldProblem('placeOfService', '00')).toBe('Unknown place of service code');
    expect(addServiceLineFieldProblem('placeOfService', '')).toBeUndefined();
    expect(addServiceLineFieldProblem('serviceDate', '2026-02-02')).toBeUndefined();
    expect(addServiceLineFieldProblem('serviceDate', '02/02/2026')).toContain('ISO date');
    expect(addServiceLineFieldProblem('serviceDate', undefined)).toBeUndefined(); // inherits first line's date
    expect(addServiceLineFieldProblem('serviceDate', '')).toBeUndefined();
    expect(addServiceLineFieldProblem('serviceDate', { source: 'firstServiceLineDate' })).toBeUndefined();
    expect(addServiceLineFieldProblem('serviceDate', { source: 'bogus' } as never)).toBe('Unknown date source');
  });

  it('requires diagnosis pointers only when diagnosisMode is "specific"', () => {
    // No mode and no pointers: defaults to the primary diagnosis, so blank is fine.
    expect(addServiceLineFieldProblem('diagnosisPointers', undefined)).toBeUndefined();
    expect(addServiceLineFieldProblem('diagnosisPointers', undefined, { diagnosisMode: 'primary' })).toBeUndefined();
    expect(addServiceLineFieldProblem('diagnosisPointers', undefined, { diagnosisMode: 'all' })).toBeUndefined();
    // Explicit 'specific' with no pointers is a mistake, not "use the default".
    expect(addServiceLineFieldProblem('diagnosisPointers', '', { diagnosisMode: 'specific' })).toContain('required');
    expect(addServiceLineFieldProblem('diagnosisPointers', '  ', { diagnosisMode: 'specific' })).toContain('required');
    expect(addServiceLineFieldProblem('diagnosisPointers', '1,2', { diagnosisMode: 'specific' })).toBeUndefined();
  });

  it('collects applyTag names across nested conditionals', () => {
    const names = collectApplyTagNames({
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'conditional',
              conditional: {
                branches: [
                  {
                    condition: { type: 'all' },
                    outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: 'VIP' }] },
                  },
                ],
                otherwise: { type: 'actions', actions: [{ type: 'applyTag', tag: HOLD_TAG_NAME }] },
              },
            },
          },
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'applyTag', tag: 'VIP' },
                { type: 'setField', field: 'patient.state', value: 'CA' },
              ],
            },
          },
        ],
      },
    });
    expect(names).toEqual(['VIP', HOLD_TAG_NAME]);
  });

  it('validates provider/facility reference values against their Type/id encoding', () => {
    const billingRef = field('billingProvider.ref');
    const facilityRef = field('serviceFacility.ref');
    expect(field('renderingProvider.ref').providerRole).toBe('rendering');
    expect(billingRef.providerRole).toBe('billing');

    expect(setFieldValueProblem(billingRef, 'Organization/org-1')).toBeUndefined();
    expect(setFieldValueProblem(billingRef, 'Practitioner/abc.def-123')).toBeUndefined();
    expect(setFieldValueProblem(billingRef, 'org-1')).toContain('provider reference');
    expect(setFieldValueProblem(billingRef, 'Location/loc-1')).toContain('provider reference');
    expect(setFieldValueProblem(billingRef, '')).toBe('Value is required'); // requiredOnSet — no "clear provider"
    expect(setFieldValueProblem(facilityRef, 'Location/loc-1')).toBeUndefined();
    expect(setFieldValueProblem(facilityRef, 'Practitioner/abc')).toContain('facility reference');

    // Conditions compare the same encoding (the copy's source-resource reference).
    expect(ruleConditionValueProblem(billingRef, 'eq', 'Organization/org-1')).toBeUndefined();
    expect(ruleConditionValueProblem(billingRef, 'in', ['Organization/org-1', 'nope'])).toContain('provider reference');
    expect(ruleConditionValueProblem(facilityRef, 'exists', undefined)).toBeUndefined();
  });

  it('collects setField provider/facility refs across nested conditionals, deduped', () => {
    const refs = collectSetResourceRefs({
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'conditional',
              conditional: {
                branches: [
                  {
                    condition: { type: 'all' },
                    outcome: {
                      type: 'actions',
                      actions: [
                        { type: 'setField', field: 'billingProvider.ref', value: 'Organization/org-1' },
                        // Non-reference setFields are not collected.
                        { type: 'setField', field: 'patient.state', value: 'CA' },
                      ],
                    },
                  },
                ],
                otherwise: {
                  type: 'actions',
                  actions: [{ type: 'setField', field: 'serviceFacility.ref', value: 'Location/loc-1' }],
                },
              },
            },
          },
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [{ type: 'setField', field: 'billingProvider.ref', value: 'Organization/org-1' }],
            },
          },
        ],
      },
    });
    expect(refs).toEqual([
      { field: 'billingProvider.ref', ref: 'Organization/org-1' },
      { field: 'serviceFacility.ref', ref: 'Location/loc-1' },
    ]);
  });

  it('validates non-insurance organization values as directory ids', () => {
    const nio = field('nonInsurancePayerId');
    const uuid = '8f1f6f3e-1111-4222-8333-444455556666';
    expect(setFieldValueProblem(nio, uuid)).toBeUndefined();
    expect(setFieldValueProblem(nio, '')).toBeUndefined(); // clear is legal
    expect(setFieldValueProblem(nio, 'not-a-uuid')).toContain('non-insurance organization id');

    expect(ruleConditionValueProblem(nio, 'eq', uuid)).toBeUndefined();
    expect(ruleConditionValueProblem(nio, 'in', [uuid, 'nope'])).toContain('non-insurance organization id');
    expect(ruleConditionValueProblem(nio, 'exists', undefined)).toBeUndefined();
  });

  it('collects setField NIO ids across nested conditionals, deduped, skipping clears', () => {
    const uuidA = '8f1f6f3e-1111-4222-8333-444455556666';
    const uuidB = '2b9c0d1e-2222-4333-9444-555566667777';
    const ids = collectSetNioIds({
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'conditional',
              conditional: {
                branches: [
                  {
                    condition: { type: 'all' },
                    outcome: {
                      type: 'actions',
                      actions: [
                        { type: 'setField', field: 'nonInsurancePayerId', value: uuidA },
                        // Other setFields and clears are not collected.
                        { type: 'setField', field: 'patient.state', value: 'CA' },
                        { type: 'setField', field: 'nonInsurancePayerId', value: '' },
                      ],
                    },
                  },
                ],
                otherwise: {
                  type: 'actions',
                  actions: [{ type: 'setField', field: 'nonInsurancePayerId', value: uuidB }],
                },
              },
            },
          },
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [{ type: 'setField', field: 'nonInsurancePayerId', value: uuidA }],
            },
          },
        ],
      },
    });
    expect(ids).toEqual([uuidA, uuidB]);
  });

  it('detects applyChargeMasterPrices actions anywhere in the conditional tree', () => {
    expect(
      ruleUsesChargeMasterPrices({
        conditional: {
          branches: [
            {
              condition: { type: 'all' },
              outcome: {
                type: 'conditional',
                conditional: {
                  branches: [{ condition: { type: 'all' }, outcome: { type: 'noop' } }],
                  otherwise: {
                    type: 'actions',
                    actions: [{ type: 'applyChargeMasterPrices', match: { type: 'all' } }],
                  },
                },
              },
            },
          ],
        },
      })
    ).toBe(true);
    expect(
      ruleUsesChargeMasterPrices({
        conditional: {
          branches: [
            {
              condition: { type: 'all' },
              outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: 'VIP' }] },
            },
          ],
        },
      })
    ).toBe(false);
  });

  it('detects the "Coverage (from patient)" field in nested conditions and setField actions', () => {
    // A condition inside a nested group references the field.
    expect(
      ruleReferencesPatientCoverage({
        conditional: {
          branches: [
            {
              condition: {
                type: 'group',
                logic: 'and',
                conditions: [
                  { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
                  { type: 'field', field: PATIENT_COVERAGE_FIELD_ID, operator: 'notExists' },
                ],
              },
              outcome: { type: 'noop' },
            },
          ],
        },
      })
    ).toBe(true);
    // A setField action inside a nested conditional's otherwise references the field.
    expect(
      ruleReferencesPatientCoverage({
        conditional: {
          branches: [
            {
              condition: { type: 'all' },
              outcome: {
                type: 'conditional',
                conditional: {
                  branches: [{ condition: { type: 'all' }, outcome: { type: 'noop' } }],
                  otherwise: {
                    type: 'actions',
                    actions: [{ type: 'setField', field: PATIENT_COVERAGE_FIELD_ID, value: 'workersComp' }],
                  },
                },
              },
            },
          ],
        },
      })
    ).toBe(true);
    // Other fields don't trigger the prefetch.
    expect(
      ruleReferencesPatientCoverage({
        conditional: {
          branches: [
            {
              condition: { type: 'field', field: 'insurance.memberId', operator: 'exists' },
              outcome: { type: 'actions', actions: [{ type: 'setField', field: 'insurance.memberId', value: 'X' }] },
            },
          ],
        },
      })
    ).toBe(false);
  });
});

describe('referring / ordering / supervising provider fields', () => {
  const CARE_TEAM_FIELDS = ['referringProvider.ref', 'orderingProvider.ref', 'supervisingProvider.ref'];
  const def = (id: string): RuleFieldDef => {
    const found = getFieldDef(id, 'claim');
    if (!found) throw new Error(`missing field ${id}`);
    return found;
  };

  it('parses a setField action with a literal, an empty, or a derived rendering-provider value', () => {
    for (const value of ['Practitioner/doc-1', '', null, { source: 'renderingProvider' }]) {
      expect(RuleActionSchema.safeParse({ type: 'setField', field: 'referringProvider.ref', value }).success).toBe(
        true
      );
    }
    expect(
      RuleActionSchema.safeParse({ type: 'setField', field: 'referringProvider.ref', value: { source: 'nope' } })
        .success
    ).toBe(false);
  });

  it.each(CARE_TEAM_FIELDS)('%s takes an individual provider, the rendering provider, or empty', (id) => {
    const field = def(id);
    expect(field.settable).toBe(true);
    expect(field.providerRole).toBe('rendering');
    expect(setFieldValueProblem(field, 'Practitioner/doc-1')).toBeUndefined();
    expect(setFieldValueProblem(field, { source: 'renderingProvider' })).toBeUndefined();
    expect(setFieldValueProblem(field, '')).toBeUndefined(); // clears the role
    expect(setFieldValueProblem(field, 'Organization/org-1')).toContain('individual provider');
    expect(ruleConditionValueProblem(field, 'eq', 'Organization/org-1')).toContain('individual provider');
    expect(ruleConditionValueProblem(field, 'notExists', undefined)).toBeUndefined();
  });

  it('rejects a derived provider source on any other field', () => {
    expect(setFieldValueProblem(def('renderingProvider.ref'), { source: 'renderingProvider' })).toContain(
      'does not accept a derived value'
    );
    expect(setFieldValueProblem(def('patient.state'), { source: 'renderingProvider' })).toContain(
      'does not accept a derived value'
    );
    const problems = validateRuleFieldReferences({
      name: 'My rule',
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'setField', field: 'supervisingProvider.ref', value: { source: 'renderingProvider' } },
                { type: 'setField', field: 'billingProvider.ref', value: { source: 'renderingProvider' } },
              ],
            },
          },
        ],
      },
    });
    expect(problems).toEqual([
      'rule "My rule" sets "billingProvider.ref" to an invalid value: This property does not accept a derived value',
    ]);
  });

  it('collects literal refs for prefetch and save-time checks, but not derived sources', () => {
    const refs = collectSetResourceRefs({
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'setField', field: 'referringProvider.ref', value: 'Practitioner/doc-1' },
                { type: 'setField', field: 'orderingProvider.ref', value: { source: 'renderingProvider' } },
                { type: 'setField', field: 'supervisingProvider.ref', value: '' },
              ],
            },
          },
        ],
      },
    });
    expect(refs).toEqual([{ field: 'referringProvider.ref', ref: 'Practitioner/doc-1' }]);
  });
});

describe('validateRuleFieldReferences', () => {
  const ruleWith = (conditional: BillingRule['conditional']): { name: string; conditional: typeof conditional } => ({
    name: 'My rule',
    conditional,
  });

  it('accepts a rule that only references catalog fields', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: {
              type: 'group',
              logic: 'and',
              conditions: [
                { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
                { type: 'field', field: 'patient.birthDate', operator: 'lt', value: '2008-01-01' },
              ],
            },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'status.arStage', value: 'patient-ar' }] },
          },
        ],
      })
    );
    expect(problems).toEqual([]);
  });

  it('reports malformed provider/facility references and unsupported ref operators', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            // ENUM_OPS only — fragment matching an opaque reference is meaningless.
            condition: { type: 'field', field: 'billingProvider.ref', operator: 'contains', value: 'Organization' },
            outcome: {
              type: 'actions',
              actions: [{ type: 'setField', field: 'serviceFacility.ref', value: 'loc-1' }],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('unsupported operator "contains"');
    expect(problems[1]).toContain('sets "serviceFacility.ref" to an invalid value');
    expect(problems[1]).toContain('facility reference');
  });

  it('takes only whole service values: contains, starts with and patterns are rejected', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: {
              type: 'group',
              logic: 'or',
              conditions: [
                { type: 'field', field: 'service', operator: 'in', value: ['Workers Comp', 'urgent-care'] },
                { type: 'field', field: 'service', operator: 'startsWith', value: 'pre-' },
                { type: 'field', field: 'service', operator: 'matches', value: '^Workers' },
              ],
            },
            outcome: { type: 'noop' },
          },
        ],
      })
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('condition on "service" with unsupported operator "startsWith"');
    expect(problems[1]).toContain('condition on "service" with unsupported operator "matches"');
  });

  it('accepts a compilable regex condition and rejects an uncompilable one, in conditions and line matches', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: {
              type: 'group',
              logic: 'and',
              conditions: [
                { type: 'field', field: 'cptCodes', operator: 'matches', value: '^9938[1-7]$' },
                { type: 'field', field: 'diagnosisCodes', operator: 'notMatches', value: '9938[1-7' },
              ],
            },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'removeServiceLines',
                  match: { type: 'field', property: 'cptCode', operator: 'matches', value: '(' },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('condition on "diagnosisCodes" with an invalid value');
    expect(problems[0]).toContain('valid regular expression');
    expect(problems[1]).toContain('matches service lines on "cptCode" with an invalid value');
    // Regex operators are not offered on opaque reference fields.
    const refProblems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'field', field: 'serviceFacility.ref', operator: 'matches', value: 'Location/.*' },
            outcome: { type: 'noop' },
          },
        ],
      })
    );
    expect(refProblems).toHaveLength(1);
    expect(refProblems[0]).toContain('unsupported operator "matches"');
  });

  it('reports unknown condition fields and unknown or read-only setField targets, including nested ones', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'field', field: 'not.a.field', operator: 'exists' },
            outcome: {
              type: 'conditional',
              conditional: {
                branches: [
                  {
                    condition: { type: 'all' },
                    outcome: { type: 'actions', actions: [{ type: 'setField', field: 'billed', value: '0' }] },
                  },
                ],
                otherwise: { type: 'actions', actions: [{ type: 'setField', field: 'nope', value: 'x' }] },
              },
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('unknown property "not.a.field"');
    expect(problems[1]).toContain('read-only property "billed"');
    expect(problems[2]).toContain('unknown property "nope"');
  });

  it('validates service line matches and set targets', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'updateServiceLines',
                  match: { type: 'field', property: 'notALineProperty', operator: 'eq', value: 'x' },
                  set: { property: 'alsoNotOne', value: 'y' },
                },
                {
                  type: 'updateServiceLines',
                  match: { type: 'field', property: 'modifiers', operator: 'gt', value: '2' },
                  set: { property: 'units', value: '2', operation: 'add' },
                },
                {
                  type: 'removeServiceLines',
                  match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('matches service lines on unknown property "notALineProperty"');
    expect(problems[1]).toContain('updates unknown service line property "alsoNotOne"');
    expect(problems[2]).toContain('matches service lines on "modifiers" with unsupported operator "gt"');
    expect(problems[3]).toContain('uses operation "add" on non-list service line property "units"');
  });

  it('rejects a derived date-source value on a non-date service line property', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'updateServiceLines',
                  match: { type: 'all' },
                  set: { property: 'cptCode', value: { source: 'firstServiceLineDate' } as never },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('updates service line property "cptCode" with an invalid value');
    expect(problems[0]).toContain('does not accept a derived value');
  });

  it('validates the applyChargeMasterPrices line match like the other service-line actions', () => {
    expect(
      validateRuleFieldReferences(
        ruleWith({
          branches: [
            {
              condition: { type: 'all' },
              outcome: {
                type: 'actions',
                actions: [
                  { type: 'applyChargeMasterPrices', match: { type: 'all' } },
                  {
                    type: 'applyChargeMasterPrices',
                    match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
                  },
                ],
              },
            },
          ],
        })
      )
    ).toEqual([]);

    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'applyChargeMasterPrices',
                  match: { type: 'field', property: 'notALineProperty', operator: 'eq', value: 'x' },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('matches service lines on unknown property "notALineProperty"');
  });

  it('reports unsupported condition operators and invalid condition/action values', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: {
              type: 'group',
              logic: 'and',
              conditions: [
                // state became a select field: fragment operators are no longer offered for it.
                { type: 'field', field: 'patient.state', operator: 'contains', value: 'C' },
                { type: 'field', field: 'renderingProvider.npi', operator: 'eq', value: '1234567890' },
                { type: 'field', field: 'payerId', operator: 'eq', value: '' },
              ],
            },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'setField', field: 'billingProvider.taxId', value: '12-3456789' },
                { type: 'setField', field: 'payerId', value: '' },
                {
                  type: 'updateServiceLines',
                  match: { type: 'all' },
                  set: { property: 'serviceDate', value: '02/02/2026' },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(6);
    expect(problems[0]).toContain('condition on "patient.state" with unsupported operator "contains"');
    expect(problems[1]).toContain('condition on "renderingProvider.npi" with an invalid value');
    expect(problems[2]).toContain('condition on "payerId" with an invalid value: Value is required');
    expect(problems[3]).toContain('sets "billingProvider.taxId" to an invalid value');
    expect(problems[4]).toContain('sets "payerId" to an invalid value: Value is required');
    expect(problems[5]).toContain('updates service line property "serviceDate" with an invalid value');
  });

  it('validates add-service-line field formats', () => {
    const problems = validateRuleFieldReferences(
      ruleWith({
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'addServiceLine',
                  line: { cptCode: '99050', charges: 'a lot', units: '-1', diagnosisPointers: '1,x' },
                },
              ],
            },
          },
        ],
      })
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('adds a service line: Charges must be a non-negative number');
    expect(problems[1]).toContain('adds a service line: Units must be a positive number');
    expect(problems[2]).toContain('adds a service line: Diagnosis pointers must be comma-separated numbers');
  });
});

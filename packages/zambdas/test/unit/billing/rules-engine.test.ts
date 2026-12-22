import {
  Basic,
  ChargeItemDefinition,
  Claim,
  Coverage,
  Location,
  Organization,
  Practitioner,
  Reference,
  RelatedPerson,
} from 'fhir/r4b';
import { getCoveragePlanType } from 'utils/lib/fhir/billing';
import { CPT_CODE_SYSTEM, FHIR_IDENTIFIER_NPI } from 'utils/lib/fhir/constants';
import { getPayerUrl } from 'utils/lib/helpers/helpers';
import {
  CLAIM_ACCIDENT_STATE_EXTENSION_URL,
  CLAIM_ACCIDENT_TYPE_EXTENSION_URLS,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  EXTENSION_URL_CPT_MODIFIER,
} from 'utils/lib/helpers/rcm/constants';
import { CLAIM_TAG_SYSTEM, X12_ADJUSTMENT_GROUP_CODE } from 'utils/lib/types/data/billing/billing.constants';
import { BillingInsuranceType } from 'utils/lib/types/data/billing/billing.schemas';
import { ChargeItemDefinitionDefault } from 'utils/lib/types/data/billing/billing.types';
import { CUSTOM_INSURANCE_ORG_KIND_CODE } from 'utils/lib/types/data/billing/custom-insurance-org.types';
import {
  CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
  CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM,
  NIO_ORGANIZATION_KIND_SYSTEM,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import { RULES_ENGINE_TYPES } from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  CARE_TEAM_PROVIDER_FIELD_IDS,
  collectSetPayerIds,
  ERA_CARC_PROPERTY_CATALOG,
  ERA_SERVICE_LINE_PROPERTY_CATALOG,
  RULE_FIELD_CATALOG,
  SERVICE_LINE_PROPERTY_CATALOG,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import { BillingRule } from 'utils/lib/types/data/billing/rules-engine.schemas';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { describe, expect, it } from 'vitest';
import { OYSTEHR_ADJUDICATION_SYSTEM, X12_ADJUSTMENT_GROUP_SYSTEM } from '../../../src/billing/claim-amounts';
import { CARC_REASON_SYSTEM } from '../../../src/billing/manual-era';
import {
  DERIVED_SOURCE_WRITABLE_FIELD_IDS,
  ERA_CARC_READABLE_PROPERTY_IDS,
  ERA_SERVICE_LINE_READABLE_PROPERTY_IDS,
  EraServiceLine,
  READABLE_FIELD_IDS,
  readEraCarcProperty,
  readEraServiceLineProperty,
  readField,
  readServiceLineProperty,
  resolveDateValue,
  resolveFacilityPlaceOfService,
  RulesEngineClaimModel,
  SERVICE_LINE_READABLE_PROPERTY_IDS,
  SERVICE_LINE_WRITABLE_PROPERTY_IDS,
  WRITABLE_FIELD_IDS,
  writeField,
} from '../../../src/billing/rules-engine/claim-model';
import {
  RULE_DEFINITION_EXTENSION_URL,
  RULES_ENGINE_FHIR,
  RULES_ENGINE_TAG_SYSTEM,
  RULES_ENGINE_TASK_SYSTEM,
  rulesEngineForTaskCode,
} from '../../../src/billing/rules-engine/constants';
import {
  applyAction,
  evaluateCondition,
  evaluateOperator,
  executeRule,
} from '../../../src/billing/rules-engine/evaluator';
import {
  buildRulesEngineKickoffTask,
  listToRules,
  RULES_ENGINE_INPUT_PAYER_CLAIM_CONTROL_NUMBER_CODE,
  RULES_ENGINE_INPUT_SKIP_RULES_CODE,
  RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
  RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
  RULES_ENGINE_INPUT_SYSTEM,
  rulesToList,
} from '../../../src/billing/rules-engine/serialization';
import {
  BILLING_WORKING_COPY_TAG,
  buildNoCoverageStub,
  CHARGE_ITEM_DEFINITION_DEFAULT_SYSTEM,
  ClaimCareTeamRole,
  copySourceRef,
  ERA_ITEM_PROCEDURE_CODE_EXTENSION,
  EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
  EXTENSION_CLAIM_FACILITY_TYPE_CODE,
  EXTENSION_CLAIM_FREQUENCY_CODE,
  EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
  EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
  getClaimCareTeamRoleMember,
  getClaimRenderingCareTeamMember,
  LICENSE_TAG,
  prepareWorkingCopy,
  PROVIDER_ROLE_TAG,
  setClaimItemOrderingProviders,
  SOURCE_IDENTIFIER_SYSTEM,
} from '../../../src/billing/shared';

const makeModel = (): RulesEngineClaimModel => ({
  claim: {
    resourceType: 'Claim',
    status: 'draft',
    use: 'claim',
    type: { coding: [] },
    patient: { reference: 'Patient/p1' },
    created: '2026-01-01',
    provider: {},
    priority: { coding: [] },
    insurance: [
      { sequence: 1, focal: true, coverage: { reference: 'Coverage/cov-primary' } },
      { sequence: 2, focal: false, coverage: { reference: 'Coverage/cov-secondary' } },
    ],
    diagnosis: [{ sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } }],
    item: [
      {
        sequence: 1,
        productOrService: { coding: [{ code: '99213' }] },
        servicedPeriod: { start: '2026-01-05' },
        locationCodeableConcept: { coding: [{ code: '20' }] },
        net: { value: 125.5, currency: 'USD' },
      },
    ],
    total: { value: 125.5, currency: 'USD' },
    extension: [
      {
        url: EXTENSION_CLAIM_FACILITY_TYPE_CODE,
        valueString: '79',
      },
      {
        url: EXTENSION_CLAIM_FREQUENCY_CODE,
        valueString: '1',
      },
      {
        url: EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
        valueString: '12',
      },
      {
        url: EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
        valueString: '3',
      },
      {
        url: EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
        valueString: '4',
      },
    ],
  } as Claim,
  patient: {
    resourceType: 'Patient',
    name: [{ given: ['Jane'], family: 'Doe' }],
    birthDate: '1990-01-01',
    gender: 'female',
    address: [{ line: ['1 Main St'], city: 'Oakland', state: 'CA', postalCode: '94601' }],
  },
  coverages: [
    {
      resourceType: 'Coverage',
      id: 'cov-primary',
      status: 'active',
      beneficiary: { reference: 'Patient/p1' },
      subscriber: { reference: 'RelatedPerson/rp-1' },
      subscriberId: 'MEM-123',
      payor: [{ reference: getPayerUrl('123456') }],
    },
    {
      resourceType: 'Coverage',
      id: 'cov-secondary',
      status: 'active',
      beneficiary: { reference: 'Patient/p1' },
      subscriberId: 'MEM-456',
      payor: [{ reference: getPayerUrl('222222') }],
    },
  ],
  renderingProvider: {
    resourceType: 'Practitioner',
    name: [{ family: 'Smith' }],
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '1234567890' }],
  },
  billingProvider: {
    resourceType: 'Organization',
    name: 'Acme Medical Group',
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '8888888888' }],
  },
  serviceFacility: {
    resourceType: 'Location',
    name: 'Main Clinic',
    address: { state: 'CA' },
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '9999999999' }],
  },
  subscribers: [
    {
      resourceType: 'RelatedPerson',
      id: 'rp-1',
      patient: { reference: 'Patient/p1' },
      name: [{ given: ['Pat'], family: 'Holder' }],
      birthDate: '1980-05-05',
      gender: 'male',
    },
  ],
  claimResponses: [
    {
      resourceType: 'ClaimResponse',
      id: 'cr-1',
      insurer: { reference: getPayerUrl('222222') },
      created: '2026-01-02',
      status: 'active',
      outcome: 'complete',
      patient: { reference: 'Patient/p1' },
      use: 'claim',
      type: { coding: [] },
      total: [
        {
          category: { coding: [{ system: OYSTEHR_ADJUDICATION_SYSTEM, code: 'paid' }] },
          amount: {
            value: 25,
            currency: 'USD',
          },
        },
      ],
      item: [
        {
          itemSequence: 1,
          adjudication: [
            {
              category: { coding: [{ system: OYSTEHR_ADJUDICATION_SYSTEM, code: 'paid' }] },
              amount: {
                value: 25,
                currency: 'USD',
              },
            },
            {
              category: { coding: [{ system: OYSTEHR_ADJUDICATION_SYSTEM, code: 'allowed' }] },
              amount: {
                value: 100,
                currency: 'USD',
              },
            },
            {
              // allowed
              category: {
                coding: [
                  { system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation },
                ],
              },
              reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B6' }] },
              amount: {
                value: 100,
                currency: 'USD',
              },
            },
          ],
          extension: [{ url: ERA_ITEM_PROCEDURE_CODE_EXTENSION, valueString: '99213' }],
        },
      ],
      addItem: [
        {
          productOrService: {
            coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation }],
          },
          adjudication: [
            {
              // allowed
              category: {
                coding: [
                  { system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation },
                ],
              },
              reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B6' }] },
              amount: {
                value: 100,
                currency: 'USD',
              },
            },
          ],
        },
      ],
      extension: [
        {
          url: 'https://extensions.fhir.oystehr.com/era-status-code',
          valueString: '2',
        },
        {
          url: 'https://extensions.fhir.oystehr.com/era-outpatient-remark-code-1',
          valueString: 'M1',
        },
      ],
    },
  ],
});

const claimTags = (model: RulesEngineClaimModel): string[] =>
  (model.claim.meta?.tag ?? []).filter((t) => t.system === CLAIM_TAG_SYSTEM).map((t) => t.code as string);

describe('field catalog / claim-model pairing', () => {
  // The catalog (utils) drives the rule-builder UI; the readers/writers live here. Guard the pairing
  // so adding a field to one side without the other fails fast.
  it('every catalog field has a reader, and exactly the settable fields have writers', () => {
    const catalogIds = RULE_FIELD_CATALOG.filter((f) => !f.itemCatalog).map((f) => f.id);
    expect([...READABLE_FIELD_IDS].sort()).toEqual([...catalogIds].sort());
    const settableIds = RULE_FIELD_CATALOG.filter((f) => f.settable).map((f) => f.id);
    expect([...WRITABLE_FIELD_IDS].sort()).toEqual([...settableIds].sort());
    const derivedIds = RULE_FIELD_CATALOG.filter((f) => f.providerSources?.length).map((f) => f.id);
    expect([...DERIVED_SOURCE_WRITABLE_FIELD_IDS].sort()).toEqual([...derivedIds].sort());
  });

  it('every service line property has a reader, and exactly the settable ones have writers', () => {
    const propertyIds = SERVICE_LINE_PROPERTY_CATALOG.map((p) => p.id);
    expect([...SERVICE_LINE_READABLE_PROPERTY_IDS].sort()).toEqual([...propertyIds].sort());
    const settableIds = SERVICE_LINE_PROPERTY_CATALOG.filter((p) => p.settable).map((p) => p.id);
    expect([...SERVICE_LINE_WRITABLE_PROPERTY_IDS].sort()).toEqual([...settableIds].sort());
  });

  it('every ERA CARC property has a reader, and exactly the settable ones have writers', () => {
    const propertyIds = ERA_CARC_PROPERTY_CATALOG.map((p) => p.id);
    expect([...ERA_CARC_READABLE_PROPERTY_IDS].sort()).toEqual([...propertyIds].sort());
    const settableIds = ERA_CARC_PROPERTY_CATALOG.filter((p) => p.settable).map((p) => p.id);
    expect([]).toEqual([...settableIds].sort());
  });

  it('every ERA service line property has a reader, and exactly the settable ones have writers', () => {
    const propertyIds = ERA_SERVICE_LINE_PROPERTY_CATALOG.filter((f) => !f.itemCatalog).map((p) => p.id);
    expect([...ERA_SERVICE_LINE_READABLE_PROPERTY_IDS].sort()).toEqual([...propertyIds].sort());
    const settableIds = ERA_SERVICE_LINE_PROPERTY_CATALOG.filter((p) => p.settable).map((p) => p.id);
    expect([]).toEqual([...settableIds].sort());
  });
});

describe('resolveDateValue', () => {
  it('returns a literal string as-is', () => {
    const m = makeModel();
    expect(resolveDateValue('2026-03-15', m)).toEqual({ value: '2026-03-15' });
  });

  it("falls back to the first service line's date when blank or omitted", () => {
    const m = makeModel();
    expect(resolveDateValue('', m)).toEqual({ value: '2026-01-05' });
    expect(resolveDateValue(undefined, m)).toEqual({ value: '2026-01-05' });
  });

  it('errors on blank/omitted when the claim has no existing service lines', () => {
    const m = makeModel();
    m.claim.item = [];
    expect(resolveDateValue(undefined, m)).toEqual({
      error: 'no service date could be resolved — the claim has no existing service lines to inherit one from',
    });
  });

  it('reads firstServiceLineDate explicitly, same as the blank fallback', () => {
    const m = makeModel();
    expect(resolveDateValue({ source: 'firstServiceLineDate' }, m)).toEqual({ value: '2026-01-05' });
    m.claim.item = [];
    expect(resolveDateValue({ source: 'firstServiceLineDate' }, m)).toEqual({
      error: 'no service date could be resolved — the claim has no existing service lines to inherit one from',
    });
  });
});

describe('resolveFacilityPlaceOfService', () => {
  it("reads the CMS place-of-service code off the claim's service facility", () => {
    const m = makeModel();
    m.serviceFacility!.extension = [{ url: CODE_SYSTEM_CMS_PLACE_OF_SERVICE, valueString: '11' }];
    expect(resolveFacilityPlaceOfService(m)).toEqual({ value: '11' });
  });

  it('errors when the facility has no place-of-service code configured', () => {
    const m = makeModel();
    expect(resolveFacilityPlaceOfService(m)).toEqual({
      error: "Claim's facility has no place-of-service code configured",
    });
  });

  it('errors when the claim has no service facility at all', () => {
    const m = makeModel();
    m.serviceFacility = undefined;
    expect(resolveFacilityPlaceOfService(m)).toEqual({
      error: 'The claim has no service facility set',
    });
  });
});

describe('rules-engine evaluator', () => {
  it('evaluateOperator covers the operators', () => {
    expect(evaluateOperator('eq', '123456', '123456')).toBe(true);
    expect(evaluateOperator('eq', '123456', '999')).toBe(false);
    expect(evaluateOperator('neq', '123456', '999')).toBe(true);
    expect(evaluateOperator('in', 'b', ['a', 'b', 'c'])).toBe(true);
    expect(evaluateOperator('notIn', 'z', ['a', 'b'])).toBe(true);
    expect(evaluateOperator('contains', ['Hold', 'VIP'], 'Hold')).toBe(true);
    expect(evaluateOperator('notContains', ['VIP'], 'Hold')).toBe(true);
    expect(evaluateOperator('exists', '')).toBe(false);
    expect(evaluateOperator('exists', 'x')).toBe(true);
    expect(evaluateOperator('notExists', undefined)).toBe(true);
  });

  it('matches string prefixes with startsWith / notStartsWith', () => {
    expect(evaluateOperator('startsWith', 'XKD-4451', 'XKD')).toBe(true);
    expect(evaluateOperator('startsWith', 'AXKD-4451', 'XKD')).toBe(false);
    expect(evaluateOperator('notStartsWith', 'AXKD-4451', 'XKD')).toBe(true);
    expect(evaluateOperator('notStartsWith', 'XKD-4451', 'XKD')).toBe(false);
    // Prefix matching is for text values: lists and missing values never start with anything.
    expect(evaluateOperator('startsWith', ['XKD-1'], 'XKD')).toBe(false);
    expect(evaluateOperator('startsWith', undefined, 'XKD')).toBe(false);
    expect(evaluateOperator('startsWith', 'XKD-4451', undefined)).toBe(false);
    expect(evaluateOperator('notStartsWith', undefined, 'XKD')).toBe(true);
  });

  it('matches regex patterns with matches / notMatches', () => {
    // Standard (unanchored) semantics: the pattern may match anywhere unless the author anchors it.
    expect(evaluateOperator('matches', '99381', '9938')).toBe(true);
    expect(evaluateOperator('matches', '199381', '^9938[1-7]$')).toBe(false);
    expect(evaluateOperator('matches', '99381', '^9938[1-7]$')).toBe(true);
    expect(evaluateOperator('matches', '99388', '^9938[1-7]$')).toBe(false);
    expect(evaluateOperator('notMatches', '99388', '^9938[1-7]$')).toBe(true);
    // A list matches when any entry does; notMatches means no entry does.
    expect(evaluateOperator('matches', ['99213', '99385'], '^9938[1-7]$')).toBe(true);
    expect(evaluateOperator('notMatches', ['99213', '99385'], '^9938[1-7]$')).toBe(false);
    expect(evaluateOperator('notMatches', ['99213', '87880'], '^9938[1-7]$')).toBe(true);
    // Missing values never match; notMatches is true for them (like neq/notContains).
    expect(evaluateOperator('matches', undefined, '^9938')).toBe(false);
    expect(evaluateOperator('notMatches', undefined, '^9938')).toBe(true);
    expect(evaluateOperator('matches', '99381', undefined)).toBe(false);
    // An uncompilable pattern (kept out by save-time validation) evaluates as no-match, not a throw.
    expect(evaluateOperator('matches', '99381', '9938[1-7')).toBe(false);
    expect(evaluateOperator('notMatches', '99381', '9938[1-7')).toBe(true);
  });

  it('evaluates the canonical "a CPT code in the 9938x range" condition', () => {
    const m = makeModel();
    expect(
      evaluateCondition({ type: 'field', field: 'cptCodes', operator: 'matches', value: '^992[01][0-9]$' }, 'claim', m)
    ).toBe(true);
    expect(
      evaluateCondition({ type: 'field', field: 'cptCodes', operator: 'matches', value: '^9938[1-7]$' }, 'claim', m)
    ).toBe(false);
    expect(
      evaluateCondition({ type: 'field', field: 'cptCodes', operator: 'notMatches', value: '^9938[1-7]$' }, 'claim', m)
    ).toBe(true);
  });

  it('evaluates the canonical "member id starts with XKD" condition', () => {
    const m = makeModel();
    m.coverages[0].subscriberId = 'XKD-889-12';
    expect(
      evaluateCondition(
        { type: 'field', field: 'insurance.memberId', operator: 'startsWith', value: 'XKD' },
        'claim',
        m
      )
    ).toBe(true);
    expect(
      evaluateCondition(
        { type: 'field', field: 'insurance.memberId', operator: 'startsWith', value: 'ZZZ' },
        'claim',
        m
      )
    ).toBe(false);
  });

  it('compares numerically when both sides are numbers, lexicographically for ISO dates', () => {
    // Numeric: "9" > "100" as strings but not as numbers.
    expect(evaluateOperator('gt', '9', '100')).toBe(false);
    expect(evaluateOperator('gt', '125.5', '100')).toBe(true);
    expect(evaluateOperator('gte', '100', '100')).toBe(true);
    expect(evaluateOperator('lt', '99.99', '100')).toBe(true);
    expect(evaluateOperator('lte', '100', '100')).toBe(true);
    expect(evaluateOperator('lte', '100.01', '100')).toBe(false);
    // Dates: ISO strings order chronologically.
    expect(evaluateOperator('lt', '2005-12-31', '2008-07-14')).toBe(true);
    expect(evaluateOperator('gt', '2026-01-05', '2025-12-31')).toBe(true);
    expect(evaluateOperator('gte', '2026-01-05', '2026-01-05')).toBe(true);
    // Missing/empty values never satisfy a comparison.
    expect(evaluateOperator('gt', undefined, '100')).toBe(false);
    expect(evaluateOperator('lt', undefined, '100')).toBe(false);
    expect(evaluateOperator('lte', '', '100')).toBe(false);
    expect(evaluateOperator('gt', '100', undefined)).toBe(false);
  });

  it('eq/neq/in/notIn compare numerically for number-typed properties only', () => {
    // Amounts: readers normalize ('125.5') while rule values keep the author's formatting ('125.50').
    expect(evaluateOperator('eq', '100', '100.00', { numeric: true })).toBe(true);
    expect(evaluateOperator('neq', '100', '100.00', { numeric: true })).toBe(false);
    expect(evaluateOperator('in', '30.5', ['20', '30.50'], { numeric: true })).toBe(true);
    expect(evaluateOperator('notIn', '30.5', ['20', '30.50'], { numeric: true })).toBe(false);
    // Ids stay exact strings even when they parse as numbers: member id '00123' is not '123'.
    expect(evaluateOperator('eq', '00123', '123')).toBe(false);
    expect(evaluateOperator('eq', '100', '100.00')).toBe(false);
    // The numeric flag never weakens empty/missing semantics ('' is not 0).
    expect(evaluateOperator('eq', '', '0', { numeric: true })).toBe(false);
    expect(evaluateOperator('eq', '0', '', { numeric: true })).toBe(false);

    // End to end: evaluateCondition passes the flag for the number-typed billed amount.
    const m = makeModel();
    expect(readField(m, 'billed', 'claim')).toBe('125.5');
    expect(evaluateCondition({ type: 'field', field: 'billed', operator: 'eq', value: '125.50' }, 'claim', m)).toBe(
      true
    );
    expect(
      evaluateCondition({ type: 'field', field: 'insurance.memberId', operator: 'eq', value: 'MEM-123' }, 'claim', m)
    ).toBe(true);
  });

  it('reads logical fields that span resources', () => {
    const m = makeModel();
    expect(readField(m, 'payerId', 'claim')).toBe('123456');
    expect(readField(m, 'patient.birthDate', 'claim')).toBe('1990-01-01');
    expect(readField(m, 'serviceFacility.state', 'claim')).toBe('CA');
    expect(readField(m, 'renderingProvider.npi', 'claim')).toBe('1234567890');
    expect(readField(m, 'tags', 'claim')).toEqual([]);
  });

  it('reads the claim-level fields (type, dates, amounts, code lists, billing type)', () => {
    const m = makeModel();
    expect(readField(m, 'type', 'claim')).toBe('professional');
    expect(readField(m, 'created', 'claim')).toBe('2026-01-01');
    expect(readField(m, 'serviceDate', 'claim')).toBe('2026-01-05');
    expect(readField(m, 'billed', 'claim')).toBe('125.5');
    expect(readField(m, 'billingType', 'claim')).toBe('Insurance Pay');
    expect(readField(m, 'diagnosisCodes', 'claim')).toEqual(['J06.9']);
    expect(readField(m, 'cptCodes', 'claim')).toEqual(['99213']);
    expect(readField(m, 'placeOfServiceCodes', 'claim')).toEqual(['20']);
    expect(readField(m, 'billType', 'claim')).toBe('0791');
    expect(readField(m, 'patientDischargeStatusCode', 'claim')).toBe('12');
    expect(readField(m, 'admissionType', 'claim')).toBe('3');
    expect(readField(m, 'admissionSource', 'claim')).toBe('4');
  });

  it('reads insurance, policy holder, secondary insurance, and billing provider fields', () => {
    const m = makeModel();
    expect(readField(m, 'insurance.memberId', 'claim')).toBe('MEM-123');
    expect(readField(m, 'policyHolder.firstName', 'claim')).toBe('Pat');
    expect(readField(m, 'policyHolder.birthDate', 'claim')).toBe('1980-05-05');
    expect(readField(m, 'secondaryInsurance.payerId', 'claim')).toBe('222222');
    expect(readField(m, 'secondaryInsurance.memberId', 'claim')).toBe('MEM-456');
    expect(readField(m, 'billingProvider.lastName', 'claim')).toBe('Acme Medical Group');
    expect(readField(m, 'billingProvider.npi', 'claim')).toBe('8888888888');
    expect(readField(m, 'patient.city', 'claim')).toBe('Oakland');
    expect(readField(m, 'patient.addressLine1', 'claim')).toBe('1 Main St');
  });

  it('writes claim status fields with validation and AR-stage initialization', () => {
    const m = makeModel();
    expect(readField(m, 'status.arStage', 'claim')).toBeUndefined();
    expect(writeField(m, 'status.arStage', 'insurance-payer-ar')).toBe(true);
    expect(readField(m, 'status.arStage', 'claim')).toBe('insurance-payer-ar');
    // Entering an AR stage initializes that stage's progress status, like the claim screens do.
    expect(readField(m, 'status.insuranceArStatus', 'claim')).toBe('created');
    // Invalid codes are rejected (the engine will hold the claim).
    expect(writeField(m, 'status.adjudicationStatus', 'not-a-real-code')).toBe(false);
    expect(writeField(m, 'status.adjudicationStatus', 'denied')).toBe(true);
    // Clearing back to None removes the tag.
    expect(writeField(m, 'status.adjudicationStatus', null)).toBe(true);
    expect(readField(m, 'status.adjudicationStatus', 'claim')).toBeUndefined();
  });

  it('writes claim type, service category, service date and other properties', () => {
    const m = makeModel();
    expect(writeField(m, 'type', 'institutional')).toBe(true);
    expect(readField(m, 'type', 'claim')).toBe('institutional');
    expect(writeField(m, 'type', 'dental')).toBe(false);

    expect(writeField(m, 'service', 'urgent-care')).toBe(true);
    expect(readField(m, 'service', 'claim')).toBe('urgent-care');

    expect(writeField(m, 'serviceDate', '2026-02-02')).toBe(true);
    expect(readField(m, 'serviceDate', 'claim')).toBe('2026-02-02');
    expect(m.claim.item?.[0]?.servicedPeriod?.start).toBe('2026-02-02');
    // A claim with no service lines has nothing to date — the write must fail, not no-op.
    m.claim.item = [];
    expect(writeField(m, 'serviceDate', '2026-02-02')).toBe(false);

    expect(writeField(m, 'billType', '0782')).toBe(true);
    expect(readField(m, 'billType', 'claim')).toBe('0782');

    expect(writeField(m, 'patientDischargeStatusCode', '56')).toBe(true);
    expect(readField(m, 'patientDischargeStatusCode', 'claim')).toBe('56');

    expect(writeField(m, 'admissionType', '7')).toBe(true);
    expect(readField(m, 'admissionType', 'claim')).toBe('7');

    expect(writeField(m, 'admissionSource', '8')).toBe(true);
    expect(readField(m, 'admissionSource', 'claim')).toBe('8');
  });

  it('writes coverage fields (member id, plan type) and the secondary payer', () => {
    const m = makeModel();
    expect(writeField(m, 'insurance.memberId', 'NEW-MEM')).toBe(true);
    expect(m.coverages[0].subscriberId).toBe('NEW-MEM');
    expect(writeField(m, 'insurance.planType', '12')).toBe(true);
    expect(readField(m, 'insurance.planType', 'claim')).toBe('12');
    expect(writeField(m, 'insurance.planType', 'not-a-plan-type')).toBe(false);

    expect(writeField(m, 'secondaryInsurance.payerId', '333333')).toBe(true);
    expect(m.coverages[1].payor?.[0]?.reference).toContain('333333');
    // The primary payer and the claim's insurer are untouched by a secondary payer change.
    expect(readField(m, 'payerId', 'claim')).toBe('123456');
  });

  it('writes each coverage slot to its own coverage, leaving the other slots untouched', () => {
    const prefixes = ['insurance', 'secondaryInsurance', 'tertiaryInsurance', 'quaternaryInsurance'];
    const makeFourCoverageModel = (): RulesEngineClaimModel => {
      const m = makeModel();
      m.coverages.push(
        {
          ...m.coverages[1],
          id: 'cov-tertiary',
          subscriberId: 'MEM-789',
          payor: [{ reference: getPayerUrl('444444') }],
        },
        {
          ...m.coverages[1],
          id: 'cov-quaternary',
          subscriberId: 'MEM-000',
          payor: [{ reference: getPayerUrl('555555') }],
        }
      );
      return m;
    };

    prefixes.forEach((prefix, index) => {
      const m = makeFourCoverageModel();
      const before = m.coverages.map((c) => ({ id: c.id, subscriberId: c.subscriberId, payor: c.payor }));

      expect(writeField(m, `${prefix}.memberId`, `NEW-${index}`)).toBe(true);
      expect(writeField(m, `${prefix}.payerId`, `99999${index}`)).toBe(true);
      expect(writeField(m, `${prefix}.planType`, 'MC')).toBe(true);

      m.coverages.forEach((coverage, i) => {
        expect(coverage.id).toBe(before[i].id);
        if (i === index) {
          expect(coverage.subscriberId).toBe(`NEW-${index}`);
          expect(readField(m, `${prefix}.payerId`, 'claim')).toBe(`99999${index}`);
          expect(getCoveragePlanType(coverage)).toBe('MC');
        } else {
          expect(coverage.subscriberId).toBe(before[i].subscriberId);
          expect(coverage.payor).toEqual(before[i].payor);
          expect(getCoveragePlanType(coverage)).toBeUndefined();
        }
      });
    });
  });

  it('writes policy holder fields on the subscriber working copy, failing when there is none', () => {
    const m = makeModel();
    expect(writeField(m, 'policyHolder.lastName', 'Newname')).toBe(true);
    expect(m.subscribers[0].name?.[0]?.family).toBe('Newname');
    expect(writeField(m, 'policyHolder.addressLine1', '2 Elm St')).toBe(true);
    expect(readField(m, 'policyHolder.addressLine1', 'claim')).toBe('2 Elm St');

    // Self-subscribed coverage (no RelatedPerson): the target is missing, so the write fails.
    m.coverages[0].subscriber = { reference: 'Patient/p1' };
    expect(writeField(m, 'policyHolder.lastName', 'X')).toBe(false);
  });

  it('sets the relationship to Self, making the patient the subscriber and dropping the policy holder', () => {
    const m = makeModel();
    m.coverages[0].relationship = { coding: [{ code: 'child', display: 'Child' }] };
    expect(readField(m, 'policyHolder.lastName', 'claim')).toBe('Holder');

    expect(writeField(m, 'insurance.relationship', 'Self')).toBe(true);
    expect(readField(m, 'insurance.relationship', 'claim')).toBe('Self');
    expect(m.coverages[0].relationship?.coding?.[0]?.code).toBe('self');
    expect(m.coverages[0].subscriber?.reference).toBe('Patient/p1');
    expect(m.subscribers).toEqual([]);
    expect(readField(m, 'policyHolder.lastName', 'claim')).toBeUndefined();
    // Idempotent on an already-Self coverage.
    expect(writeField(m, 'insurance.relationship', 'Self')).toBe(true);
  });

  it('only writes the Self relationship, on any coverage slot', () => {
    const m = makeModel();
    expect(writeField(m, 'insurance.relationship', 'Child')).toBe(false);
    expect(writeField(m, 'insurance.relationship', '')).toBe(false);
    expect(m.coverages[0].subscriber?.reference).toBe('RelatedPerson/rp-1');

    expect(writeField(m, 'secondaryInsurance.relationship', 'Self')).toBe(true);
    expect(readField(m, 'secondaryInsurance.relationship', 'claim')).toBe('Self');
    expect(m.coverages[1].subscriber?.reference).toBe('Patient/p1');
    // The primary coverage and its policy holder are untouched.
    expect(m.coverages[0].subscriber?.reference).toBe('RelatedPerson/rp-1');
    expect(m.subscribers.map((s) => s.id)).toEqual(['rp-1']);
    // No tertiary coverage on the claim: nothing to write.
    expect(writeField(m, 'tertiaryInsurance.relationship', 'Self')).toBe(false);
  });

  it('keeps a policy holder another coverage still subscribes through', () => {
    const m = makeModel();
    m.coverages[1].subscriber = { reference: 'RelatedPerson/rp-1' };
    expect(writeField(m, 'insurance.relationship', 'Self')).toBe(true);
    expect(readField(m, 'policyHolder.lastName', 'claim')).toBeUndefined();
    expect(readField(m, 'secondaryPolicyHolder.lastName', 'claim')).toBe('Holder');
  });

  it('runs a "Medicaid means Self" rule end to end', () => {
    const rule: BillingRule = {
      id: 'r-medicaid-self',
      name: 'Medicaid is self-subscribed',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'insurance.planType', operator: 'eq', value: 'MC' },
            outcome: {
              type: 'actions',
              actions: [{ type: 'setField', field: 'insurance.relationship', value: 'Self' }],
            },
          },
        ],
      },
    };
    const notMedicaid = makeModel();
    expect(executeRule(rule, notMedicaid).appliedActions).toHaveLength(0);
    expect(notMedicaid.coverages[0].subscriber?.reference).toBe('RelatedPerson/rp-1');

    const medicaid = makeModel();
    expect(writeField(medicaid, 'insurance.planType', 'MC')).toBe(true);
    const result = executeRule(rule, medicaid);
    expect(result.error).toBeUndefined();
    expect(result.appliedActions).toHaveLength(1);
    expect(readField(medicaid, 'insurance.relationship', 'claim')).toBe('Self');
    expect(medicaid.coverages[0].subscriber?.reference).toBe('Patient/p1');
  });

  it('writes provider and facility detail fields', () => {
    const m = makeModel();
    // First name only applies to individual providers; the billing provider is an organization.
    expect(writeField(m, 'renderingProvider.firstName', 'Sam')).toBe(true);
    expect(readField(m, 'renderingProvider.firstName', 'claim')).toBe('Sam');
    expect(writeField(m, 'billingProvider.firstName', 'Sam')).toBe(false);

    expect(writeField(m, 'billingProvider.taxId', '123456789')).toBe(true);
    expect(readField(m, 'billingProvider.taxId', 'claim')).toBe('123456789');
    expect(writeField(m, 'renderingProvider.taxonomy', '207Q00000X')).toBe(true);
    expect(readField(m, 'renderingProvider.taxonomy', 'claim')).toBe('207Q00000X');

    expect(writeField(m, 'serviceFacility.posCode', '11')).toBe(true);
    expect(readField(m, 'serviceFacility.posCode', 'claim')).toBe('11');
    expect(writeField(m, 'serviceFacility.clia', '05D1234567')).toBe(true);
    expect(readField(m, 'serviceFacility.clia', 'claim')).toBe('05D1234567');
    expect(writeField(m, 'serviceFacility.addressLine1', '500 Care Way')).toBe(true);
    expect(writeField(m, 'serviceFacility.zip', '94123')).toBe(true);
    expect(readField(m, 'serviceFacility.addressLine1', 'claim')).toBe('500 Care Way');
    expect(readField(m, 'serviceFacility.zip', 'claim')).toBe('94123');
  });

  it('reads and writes accident details, removing them when cleared', () => {
    const m = makeModel();
    expect(readField(m, 'accident.auto', 'claim')).toBe('false');
    expect(readField(m, 'accident.state', 'claim')).toBeUndefined();
    expect(readField(m, 'accident.date', 'claim')).toBeUndefined();

    expect(writeField(m, 'accident.auto', 'true')).toBe(true);
    expect(writeField(m, 'accident.other', 'true')).toBe(true);
    expect(writeField(m, 'accident.state', 'TX')).toBe(true);
    expect(writeField(m, 'accident.date', '2025-12-30')).toBe(true);
    expect(readField(m, 'accident.auto', 'claim')).toBe('true');
    expect(readField(m, 'accident.employment', 'claim')).toBe('false');
    expect(readField(m, 'accident.other', 'claim')).toBe('true');
    expect(readField(m, 'accident.state', 'claim')).toBe('TX');
    expect(readField(m, 'accident.date', 'claim')).toBe('2025-12-30');
    expect(m.claim.extension?.find((ext) => ext.url === CLAIM_ACCIDENT_TYPE_EXTENSION_URLS.auto)?.valueBoolean).toBe(
      true
    );

    // Rewriting the date updates the one supportingInfo entry instead of adding another.
    expect(writeField(m, 'accident.date', '2025-12-31')).toBe(true);
    expect(m.claim.supportingInfo).toHaveLength(1);
    expect(readField(m, 'accident.date', 'claim')).toBe('2025-12-31');

    expect(writeField(m, 'accident.auto', 'false')).toBe(true);
    expect(writeField(m, 'accident.state', '')).toBe(true);
    expect(writeField(m, 'accident.date', null)).toBe(true);
    expect(readField(m, 'accident.auto', 'claim')).toBe('false');
    expect(m.claim.extension?.some((ext) => ext.url === CLAIM_ACCIDENT_TYPE_EXTENSION_URLS.auto)).toBe(false);
    expect(m.claim.extension?.some((ext) => ext.url === CLAIM_ACCIDENT_STATE_EXTENSION_URL)).toBe(false);
    expect(m.claim.supportingInfo).toBeUndefined();

    expect(writeField(m, 'accident.auto', 'yes')).toBe(false);
    expect(writeField(m, 'accident.auto', null)).toBe(false);
    expect(writeField(m, 'accident.state', 'XX')).toBe(false);
    expect(writeField(m, 'accident.date', '12/31/2025')).toBe(false);
  });

  it('reads and writes the rendering provider license, keeping its other parts', () => {
    const m = makeModel();
    const practitioner = m.renderingProvider as Practitioner;
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBeUndefined();

    // A number without a state can't be stored unambiguously, so it needs the state first.
    expect(writeField(m, 'renderingProvider.licenseNumber', 'A12345')).toBe(false);
    expect(practitioner.identifier).toEqual([{ system: FHIR_IDENTIFIER_NPI, value: '1234567890' }]);
    expect(writeField(m, 'renderingProvider.licenseState', 'TX')).toBe(true);
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBeUndefined();
    expect(readField(m, 'renderingProvider.licenseState', 'claim')).toBe('TX');
    expect(writeField(m, 'renderingProvider.licenseNumber', 'A12345')).toBe(true);
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBe('A12345');
    expect(readField(m, 'renderingProvider.licenseState', 'claim')).toBe('TX');

    // The license type (a meta tag) is preserved and still prefixes the identifier value.
    practitioner.meta = { tag: [{ system: LICENSE_TAG, code: 'MD' }] };
    expect(writeField(m, 'renderingProvider.licenseNumber', 'B999')).toBe(true);
    expect(practitioner.identifier?.find((id) => id.value?.startsWith('MD'))?.value).toBe('MDB999TX');
    expect(readField(m, 'renderingProvider.licenseState', 'claim')).toBe('TX');

    expect(writeField(m, 'renderingProvider.licenseState', 'ZZ')).toBe(false);

    // A number ending in a state code keeps its explicit state boundary.
    practitioner.meta = undefined;
    expect(writeField(m, 'renderingProvider.licenseNumber', 'ABCAL')).toBe(true);
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBe('ABCAL');
    expect(readField(m, 'renderingProvider.licenseState', 'claim')).toBe('TX');

    // Clearing the state while a number remains would make "AL" read back as the state.
    expect(writeField(m, 'renderingProvider.licenseState', '')).toBe(false);
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBe('ABCAL');
    expect(readField(m, 'renderingProvider.licenseState', 'claim')).toBe('TX');

    // Clearing number then state removes the license identifier; the NPI stays.
    expect(writeField(m, 'renderingProvider.licenseNumber', '')).toBe(true);
    expect(writeField(m, 'renderingProvider.licenseState', '')).toBe(true);
    expect(practitioner.identifier).toEqual([{ system: FHIR_IDENTIFIER_NPI, value: '1234567890' }]);

    // Organizations carry no license.
    m.renderingProvider = m.billingProvider;
    expect(readField(m, 'renderingProvider.licenseNumber', 'claim')).toBeUndefined();
    expect(writeField(m, 'renderingProvider.licenseNumber', 'A12345')).toBe(false);
  });

  it('preserves the middle name when writing the first name, and vice versa', () => {
    const m = makeModel();
    expect(writeField(m, 'patient.middleName', 'Q')).toBe(true);
    expect(writeField(m, 'patient.firstName', 'Janet')).toBe(true);
    expect(m.patient?.name?.[0]?.given).toEqual(['Janet', 'Q']);
    expect(readField(m, 'patient.middleName', 'claim')).toBe('Q');
  });

  it('clears provider last name and facility name to undefined, never a literal empty string', () => {
    const m = makeModel();
    expect(writeField(m, 'billingProvider.lastName', '')).toBe(true);
    expect((m.billingProvider as Organization).name).toBeUndefined();
    expect(writeField(m, 'renderingProvider.lastName', '')).toBe(true);
    expect((m.renderingProvider as Practitioner).name?.[0]?.family).toBeUndefined();
    expect(writeField(m, 'serviceFacility.name', '')).toBe(true);
    expect(m.serviceFacility?.name).toBeUndefined();
  });

  it('treats a whitespace-only setField value as a clear', () => {
    const m = makeModel();
    expect(writeField(m, 'serviceFacility.name', '   ')).toBe(true);
    expect(m.serviceFacility?.name).toBeUndefined();
    expect(writeField(m, 'renderingProvider.lastName', ' ')).toBe(true);
    expect((m.renderingProvider as Practitioner).name?.[0]?.family).toBeUndefined();
  });

  it('trims surrounding whitespace from a setField value', () => {
    const m = makeModel();
    expect(writeField(m, 'serviceFacility.name', ' North Clinic ')).toBe(true);
    expect(m.serviceFacility?.name).toBe('North Clinic');
  });

  it('fails positional name/address writes that would leave a leading empty slot', () => {
    const m = makeModel();
    // A middle name with no first name would store given: ['', 'M'] — invalid FHIR.
    m.patient!.name = [{ family: 'Doe' }];
    expect(writeField(m, 'patient.middleName', 'M')).toBe(false);
    expect(m.patient?.name?.[0]?.given).toBeUndefined();

    // Clearing the first name while a middle name remains is rejected; clearing back to front works.
    m.patient!.name = [{ given: ['Jane', 'Q'], family: 'Doe' }];
    expect(writeField(m, 'patient.firstName', '')).toBe(false);
    expect(m.patient?.name?.[0]?.given).toEqual(['Jane', 'Q']);
    expect(writeField(m, 'patient.middleName', '')).toBe(true);
    expect(writeField(m, 'patient.firstName', '')).toBe(true);
    expect(m.patient?.name?.[0]?.given).toBeUndefined();

    // Same rule for address lines, on persons and the facility.
    m.patient!.address = [{ line: ['1 Main St', 'Apt 2'], city: 'Oakland' }];
    expect(writeField(m, 'patient.addressLine1', '')).toBe(false);
    expect(m.patient?.address?.[0]?.line).toEqual(['1 Main St', 'Apt 2']);
    expect(writeField(m, 'patient.addressLine2', '')).toBe(true);
    expect(writeField(m, 'patient.addressLine1', '')).toBe(true);
    expect(m.patient?.address?.[0]?.line).toBeUndefined();

    m.serviceFacility!.address = {};
    expect(writeField(m, 'serviceFacility.addressLine2', 'Suite 5')).toBe(false);
    expect(m.serviceFacility?.address?.line).toBeUndefined();
  });

  it('rejects invalid written values (the same checks save-time validation runs)', () => {
    const m = makeModel();
    expect(writeField(m, 'patient.state', 'XX')).toBe(false);
    expect(writeField(m, 'patient.state', 'CA')).toBe(true);
    expect(writeField(m, 'patient.state', null)).toBe(true); // clearing stays legal

    expect(writeField(m, 'serviceFacility.zip', '123')).toBe(false);
    expect(writeField(m, 'serviceFacility.zip', '94123-1234')).toBe(true);

    // NPI validation uses the CMS checksum, matching the provider forms.
    expect(writeField(m, 'renderingProvider.npi', '1234567890')).toBe(false);
    expect(writeField(m, 'renderingProvider.npi', '1234567893')).toBe(true);

    expect(writeField(m, 'serviceFacility.posCode', '99x')).toBe(false);
    expect(writeField(m, 'serviceFacility.posCode', '11')).toBe(true);

    expect(writeField(m, 'serviceFacility.clia', '05d1234567')).toBe(false);
    expect(writeField(m, 'serviceFacility.clia', '05D1234567')).toBe(true);

    expect(writeField(m, 'patient.birthDate', '01/01/1990')).toBe(false);
    expect(writeField(m, 'patient.birthDate', '1990-01-01')).toBe(true);
    expect(writeField(m, 'serviceDate', '02/02/2026')).toBe(false);

    expect(writeField(m, 'billingProvider.taxonomy', '207Q')).toBe(false);
    expect(writeField(m, 'billingProvider.taxId', '12-3456789')).toBe(false);
  });

  it('reads era-level fields', () => {
    const m = makeModel();
    expect(readField(m, 'era.claimStatusCode', 'claim')).toBe('2');
    expect(readField(m, 'era.paid', 'claim')).toBe('25');
    expect(readField(m, 'era.allowed', 'claim')).toBe('100');
    expect(readField(m, 'era.rarcs', 'claim')).toEqual(['M1']);
    expect(readField(m, 'era.payerId', 'claim')).toBe('222222');
    expect(readField(m, 'era.insurance', 'claim')).toBe('secondary');
  });

  it('reads era CARC fields', () => {
    const m = makeModel();
    expect(readEraCarcProperty(m.claimResponses![0]!.addItem![0]!.adjudication![0], 'groupCode')).toBe('CO');
    expect(readEraCarcProperty(m.claimResponses![0]!.addItem![0]!.adjudication![0], 'reasonCode')).toBe('B6');
    expect(readEraCarcProperty(m.claimResponses![0]!.addItem![0]!.adjudication![0], 'amount')).toBe('100');
  });

  it('reads era line-level fields', () => {
    const m = makeModel();
    const eraServiceLine: EraServiceLine = { ...m.claimResponses![0]!.item![0], claimLine: m.claim.item![0] };
    expect(readEraServiceLineProperty(eraServiceLine, 'cptCode')).toBe('99213');
    expect(readEraServiceLineProperty(eraServiceLine, 'modifiers')).toEqual([]);
    expect(readEraServiceLineProperty(eraServiceLine, 'units')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'charges')).toBe('125.5');
    expect(readEraServiceLineProperty(eraServiceLine, 'placeOfService')).toBe('20');
    expect(readEraServiceLineProperty(eraServiceLine, 'serviceDate')).toBe('2026-01-05');
    expect(readEraServiceLineProperty(eraServiceLine, 'revenueCode')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'allowed')).toBe('100');
    expect(readEraServiceLineProperty(eraServiceLine, 'coinsurance')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'copay')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'deductible')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'paid')).toBe('25');
    expect(readEraServiceLineProperty(eraServiceLine, 'patientResponsibility')).toBeUndefined();
    expect(readEraServiceLineProperty(eraServiceLine, 'rarc')).toBeUndefined();
  });

  it('reads era line-level CARC fields', () => {
    const m = makeModel();
    expect(readEraCarcProperty(m.claimResponses![0]!.item![0]!.adjudication![2], 'groupCode')).toBe('CO');
    expect(readEraCarcProperty(m.claimResponses![0]!.item![0]!.adjudication![2], 'reasonCode')).toBe('B6');
    expect(readEraCarcProperty(m.claimResponses![0]!.item![0]!.adjudication![2], 'amount')).toBe('100');
  });

  it('runs a nested service line itemMatches rule with multiple conditions', () => {
    const rule: BillingRule = {
      id: 'r-service-line-mult',
      name: 'Service line with cpt code and modifier',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: {
              type: 'field',
              field: 'serviceLine',
              operator: 'itemMatches',
              itemCondition: {
                type: 'group',
                logic: 'and',
                conditions: [
                  {
                    type: 'field',
                    field: 'cptCode',
                    operator: 'eq',
                    value: '99213',
                  },
                  {
                    type: 'field',
                    field: 'modifiers',
                    operator: 'contains',
                    value: '25',
                  },
                ],
              },
            },
            outcome: {
              type: 'actions',
              actions: [{ type: 'applyTag', tag: 'matched-service-line-multi' }],
            },
          },
        ],
      },
    };

    const noModifier = makeModel();
    expect(executeRule(rule, noModifier).appliedActions).toHaveLength(0);
    expect(((noModifier.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-multi')).toBe(
      false
    );

    const hasModifier = makeModel();
    hasModifier.claim.item![0].modifier = [
      {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
        ],
      },
    ];
    expect(executeRule(rule, hasModifier).appliedActions).toHaveLength(1);
    expect(hasModifier.claim.meta?.tag?.some((tag) => tag.code === 'matched-service-line-multi')).toBe(true);

    const hasModifierOnOtherItem = makeModel();
    hasModifierOnOtherItem.claim.item!.push({
      sequence: 2,
      productOrService: { coding: [{ code: '12345' }] },
      modifier: [
        {
          coding: [
            { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
          ],
        },
      ],
      servicedPeriod: { start: '2026-01-05' },
      locationCodeableConcept: { coding: [{ code: '20' }] },
      net: { value: 125.5, currency: 'USD' },
    });
    expect(executeRule(rule, hasModifierOnOtherItem).appliedActions).toHaveLength(0);
    expect(
      ((hasModifierOnOtherItem.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-multi')
    ).toBe(false);
  });

  it('runs a nested ERA service line itemMatches rule with multiple conditions', () => {
    const rule: BillingRule = {
      id: 'r-service-line-mult',
      name: 'Service line with cpt code and modifier',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: {
              type: 'field',
              field: 'eraServiceLine',
              operator: 'itemMatches',
              itemCondition: {
                type: 'group',
                logic: 'and',
                conditions: [
                  {
                    type: 'field',
                    field: 'cptCode',
                    operator: 'eq',
                    value: '99213',
                  },
                  {
                    type: 'field',
                    field: 'modifiers',
                    operator: 'contains',
                    value: '25',
                  },
                  {
                    type: 'field',
                    field: 'patientResponsibility',
                    operator: 'gt',
                    value: '0',
                  },
                ],
              },
            },
            outcome: {
              type: 'actions',
              actions: [{ type: 'applyTag', tag: 'matched-era-service-line-has-pr' }],
            },
          },
        ],
      },
    };

    const noEra = makeModel();
    delete noEra.claimResponses;
    expect(executeRule(rule, noEra).appliedActions).toHaveLength(0);
    expect(((noEra.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-pr')).toBe(false);

    const noModifier = makeModel();
    expect(executeRule(rule, noModifier).appliedActions).toHaveLength(0);
    expect(((noModifier.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-pr')).toBe(
      false
    );

    // modifier but no PR
    const hasModifier = makeModel();
    hasModifier.claim.item![0].modifier = [
      {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
        ],
      },
    ];
    expect(executeRule(rule, hasModifier).appliedActions).toHaveLength(0);
    expect(((hasModifier.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-pr')).toBe(
      false
    );

    const hasModifierAndPR = makeModel();
    hasModifierAndPR.claim.item![0].modifier = [
      {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
        ],
      },
    ];
    hasModifierAndPR.claimResponses![0].item![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.patientResponsibility }],
      },
      amount: { value: 20 },
    });
    expect(executeRule(rule, hasModifierAndPR).appliedActions).toHaveLength(1);
    expect(hasModifierAndPR.claim.meta?.tag?.some((tag) => tag.code === 'matched-era-service-line-has-pr')).toBe(true);

    const hasModifierOnOtherItem = makeModel();
    hasModifierOnOtherItem.claim.item!.push({
      sequence: 2,
      productOrService: { coding: [{ code: '12345' }] },
      modifier: [
        {
          coding: [
            { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
          ],
        },
      ],
      servicedPeriod: { start: '2026-01-05' },
      locationCodeableConcept: { coding: [{ code: '20' }] },
      net: { value: 125.5, currency: 'USD' },
    });
    hasModifierOnOtherItem.claimResponses![0].item![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.patientResponsibility }],
      },
      amount: { value: 20 },
    });
    expect(executeRule(rule, hasModifierOnOtherItem).appliedActions).toHaveLength(0);
    expect(
      ((hasModifierOnOtherItem.claim.meta ?? {}).tag ?? []).some(
        (tag) => tag.code === 'matched-era-service-line-has-pr'
      )
    ).toBe(false);
  });

  it('runs a nested ERA CARC itemMatches rule with multiple conditions', () => {
    const rule: BillingRule = {
      id: 'r-service-line-b7',
      name: 'Service line with CO-B7 CARC',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: {
              type: 'field',
              field: 'eraCarc',
              operator: 'itemMatches',
              itemCondition: {
                type: 'group',
                logic: 'and',
                conditions: [
                  {
                    type: 'field',
                    field: 'groupCode',
                    operator: 'eq',
                    value: 'CO',
                  },
                  {
                    type: 'field',
                    field: 'reasonCode',
                    operator: 'eq',
                    value: 'B7',
                  },
                ],
              },
            },
            outcome: {
              type: 'actions',
              actions: [{ type: 'applyTag', tag: 'matched-era-service-line-has-b7' }],
            },
          },
        ],
      },
    };

    const noEra = makeModel();
    delete noEra.claimResponses;
    expect(executeRule(rule, noEra).appliedActions).toHaveLength(0);
    expect(((noEra.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-b7')).toBe(false);

    const noAdj = makeModel();
    delete noAdj.claimResponses![0].addItem;
    expect(executeRule(rule, noAdj).appliedActions).toHaveLength(0);
    expect(((noAdj.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-b7')).toBe(false);

    const hasB7 = makeModel();
    hasB7.claimResponses![0].addItem![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation }],
      },
      reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B7' }] },
      amount: {
        value: 0,
        currency: 'USD',
      },
    });
    expect(executeRule(rule, hasB7).appliedActions).toHaveLength(1);
    expect(hasB7.claim.meta?.tag?.some((tag) => tag.code === 'matched-era-service-line-has-b7')).toBe(true);

    const hasNonCOB7 = makeModel();
    hasNonCOB7.claimResponses![0].addItem![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.patientResponsibility }],
      },
      reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B7' }] },
      amount: {
        value: 0,
        currency: 'USD',
      },
    });
    expect(executeRule(rule, hasNonCOB7).appliedActions).toHaveLength(0);
    expect(
      ((hasNonCOB7.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-era-service-line-has-b7')
    ).toBe(false);
  });

  it('runs a double-nested ERA service line CARC itemMatches rule with multiple conditions', () => {
    const rule: BillingRule = {
      id: 'r-service-line-mult',
      name: 'Service line with cpt code, modifier, and CO-B7 CARC',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: {
              type: 'field',
              field: 'eraServiceLine',
              operator: 'itemMatches',
              itemCondition: {
                type: 'group',
                logic: 'and',
                conditions: [
                  {
                    type: 'field',
                    field: 'cptCode',
                    operator: 'eq',
                    value: '99213',
                  },
                  {
                    type: 'field',
                    field: 'modifiers',
                    operator: 'contains',
                    value: '25',
                  },
                  {
                    type: 'field',
                    field: 'eraServiceLineCarc',
                    operator: 'itemMatches',
                    itemCondition: {
                      type: 'group',
                      logic: 'and',
                      conditions: [
                        {
                          type: 'field',
                          field: 'groupCode',
                          operator: 'eq',
                          value: 'CO',
                        },
                        {
                          type: 'field',
                          field: 'reasonCode',
                          operator: 'eq',
                          value: 'B7',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            outcome: {
              type: 'actions',
              actions: [{ type: 'applyTag', tag: 'matched-era-service-line-has-all-conditions' }],
            },
          },
        ],
      },
    };

    const noEra = makeModel();
    delete noEra.claimResponses;
    expect(executeRule(rule, noEra).appliedActions).toHaveLength(0);
    expect(
      ((noEra.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-all-conditions')
    ).toBe(false);

    const noModifier = makeModel();
    expect(executeRule(rule, noModifier).appliedActions).toHaveLength(0);
    expect(
      ((noModifier.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-all-conditions')
    ).toBe(false);

    // modifier but no B7
    const hasModifier = makeModel();
    hasModifier.claim.item![0].modifier = [
      {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
        ],
      },
    ];
    expect(executeRule(rule, hasModifier).appliedActions).toHaveLength(0);
    expect(
      ((hasModifier.claim.meta ?? {}).tag ?? []).some((tag) => tag.code === 'matched-service-line-has-all-conditions')
    ).toBe(false);

    const hasModifierAndB7 = makeModel();
    hasModifierAndB7.claim.item![0].modifier = [
      {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
        ],
      },
    ];
    hasModifierAndB7.claimResponses![0].item![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation }],
      },
      reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B7' }] },
      amount: { value: 0 },
    });
    expect(executeRule(rule, hasModifierAndB7).appliedActions).toHaveLength(1);
    expect(
      hasModifierAndB7.claim.meta?.tag?.some((tag) => tag.code === 'matched-era-service-line-has-all-conditions')
    ).toBe(true);

    const hasModifierOnOtherItem = makeModel();
    hasModifierOnOtherItem.claim.item!.push({
      sequence: 2,
      productOrService: { coding: [{ code: '12345' }] },
      modifier: [
        {
          coding: [
            { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier', code: '25' },
          ],
        },
      ],
      servicedPeriod: { start: '2026-01-05' },
      locationCodeableConcept: { coding: [{ code: '20' }] },
      net: { value: 125.5, currency: 'USD' },
    });
    hasModifierOnOtherItem.claimResponses![0].item![0].adjudication.push({
      category: {
        coding: [{ system: X12_ADJUSTMENT_GROUP_SYSTEM, code: X12_ADJUSTMENT_GROUP_CODE.contractualObligation }],
      },
      reason: { coding: [{ system: CARC_REASON_SYSTEM, code: 'B7' }] },
      amount: { value: 0 },
    });
    expect(executeRule(rule, hasModifierOnOtherItem).appliedActions).toHaveLength(0);
    expect(
      ((hasModifierOnOtherItem.claim.meta ?? {}).tag ?? []).some(
        (tag) => tag.code === 'matched-era-service-line-has-all-conditions'
      )
    ).toBe(false);
  });
});

describe('service line actions', () => {
  const addLine = (m: RulesEngineClaimModel, cptCode: string, charges = 100): void => {
    m.claim.item = [
      ...(m.claim.item ?? []),
      {
        sequence: (m.claim.item?.length ?? 0) + 1,
        productOrService: { coding: [{ code: cptCode }] },
        servicedPeriod: { start: '2026-01-05' },
        net: { value: charges, currency: 'USD' },
      },
    ];
  };

  it('updates only the lines matching the predicate ("change that line\'s CPT code")', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
        set: { property: 'cptCode', value: '99215' },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(readField(m, 'cptCodes', 'claim')).toEqual(['99215', '99214']);
  });

  it('treats zero matching lines as a no-op, not a failure', () => {
    const m = makeModel();
    const before = JSON.stringify(m.claim);
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'field', property: 'cptCode', operator: 'eq', value: '00000' },
        set: { property: 'units', value: '3' },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(JSON.stringify(m.claim)).toBe(before);
  });

  it('recomputes the billed total when line charges change', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    const error = applyAction(
      { type: 'updateServiceLines', match: { type: 'all' }, set: { property: 'charges', value: '50' } },
      m
    );
    expect(error).toBeUndefined();
    expect(m.claim.total?.value).toBe(100);
    expect(readField(m, 'billed', 'claim')).toBe('100');
  });

  it('stops the rule with an error when the value is invalid', () => {
    const m = makeModel();
    const rule: BillingRule = {
      id: 'r-bad-units',
      name: 'Bad units',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'updateServiceLines', match: { type: 'all' }, set: { property: 'units', value: 'lots' } },
                { type: 'setField', field: 'patient.lastName', value: 'ShouldNotApply' },
              ],
            },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.error).toContain('units');
    // The run stops at the failed action; later actions must not apply.
    expect(readField(m, 'patient.lastName', 'claim')).toBe('Doe');
  });

  it('adds, removes, and replaces modifiers via the set operation', () => {
    const m = makeModel();
    const modifiersOfLine = (): string | string[] | undefined => readServiceLineProperty(m.claim.item![0], 'modifiers');
    const setModifiers = (value: string, operation?: 'set' | 'add' | 'remove'): string | undefined =>
      applyAction(
        { type: 'updateServiceLines', match: { type: 'all' }, set: { property: 'modifiers', value, operation } },
        m
      );

    expect(setModifiers('25', 'add')).toBeUndefined();
    expect(modifiersOfLine()).toEqual(['25']);
    expect(setModifiers('25', 'add')).toBeUndefined(); // adding an existing modifier is a no-op
    expect(modifiersOfLine()).toEqual(['25']);
    expect(setModifiers('GT, 59')).toBeUndefined(); // default operation replaces the list
    expect(modifiersOfLine()).toEqual(['GT', '59']);
    expect(setModifiers('GT', 'remove')).toBeUndefined();
    expect(modifiersOfLine()).toEqual(['59']);
    expect(setModifiers('')).toBeUndefined(); // set to empty clears
    expect(modifiersOfLine()).toEqual([]);
    // add/remove need a modifier value; add/remove on a non-list property is rejected by the writer.
    expect(setModifiers('', 'add')).toContain('modifiers');
    expect(
      applyAction(
        {
          type: 'updateServiceLines',
          match: { type: 'all' },
          set: { property: 'units', value: '2', operation: 'add' },
        },
        m
      )
    ).toContain('units');
  });

  it('trims literal service line values before writing them as codes', () => {
    const m = makeModel();
    const update = (property: string, value: string, operation?: 'set' | 'add' | 'remove'): string | undefined =>
      applyAction({ type: 'updateServiceLines', match: { type: 'all' }, set: { property, value, operation } }, m);

    expect(update('modifiers', '25 ', 'add')).toBeUndefined();
    expect(readServiceLineProperty(m.claim.item![0], 'modifiers')).toEqual(['25']);
    expect(update('cptCode', ' 99214')).toBeUndefined();
    expect(m.claim.item![0].productOrService.coding?.[0]?.code).toBe('99214');
    expect(update('revenueCode', '0450 ')).toBeUndefined();
    expect(m.claim.item![0].revenue?.coding?.[0]?.code).toBe('0450');
    expect(update('modifiers', '  ', 'add')).toContain('modifiers');
  });

  it("sets a line's place of service from the claim's facility", () => {
    const m = makeModel();
    m.serviceFacility!.extension = [{ url: CODE_SYSTEM_CMS_PLACE_OF_SERVICE, valueString: '11' }];
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'all' },
        set: { property: 'placeOfService', value: { source: 'facilityPlaceOfService' } },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(readServiceLineProperty(m.claim.item![0], 'placeOfService')).toBe('11');
  });

  it('fails the rule when the facility place-of-service source cannot be resolved', () => {
    const m = makeModel();
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'all' },
        set: { property: 'placeOfService', value: { source: 'facilityPlaceOfService' } },
      },
      m
    );
    expect(error).toContain("Claim's facility has no place-of-service code configured");
    // The line's original place of service is untouched.
    expect(readServiceLineProperty(m.claim.item![0], 'placeOfService')).toBe('20');
  });

  it('removes matching lines, re-sequences survivors, and recomputes the total', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    addLine(m, '99215', 300);
    const error = applyAction(
      { type: 'removeServiceLines', match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99214' } },
      m
    );
    expect(error).toBeUndefined();
    expect(readField(m, 'cptCodes', 'claim')).toEqual(['99213', '99215']);
    expect(m.claim.item?.map((line) => line.sequence)).toEqual([1, 2]);
    expect(m.claim.total?.value).toBe(425.5);
  });

  it('removes the lines whose CPT matches a regex range', () => {
    const m = makeModel();
    addLine(m, '99381', 200);
    addLine(m, '99385', 300);
    const error = applyAction(
      {
        type: 'removeServiceLines',
        match: { type: 'field', property: 'cptCode', operator: 'matches', value: '^9938[1-7]$' },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(readField(m, 'cptCodes', 'claim')).toEqual(['99213']);
    expect(m.claim.total?.value).toBe(125.5);
  });

  it('drops the contained ordering providers only the removed lines referenced', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    addLine(m, '99215', 300);
    addLine(m, '99212', 50);
    const shared = { firstName: 'Jane', lastName: 'Shared' };
    setClaimItemOrderingProviders(m.claim, [
      shared,
      { firstName: 'John', lastName: 'Removed' },
      { ...shared },
      { firstName: 'Gregory', lastName: 'House', providerId: 'prac-1' },
    ]);
    m.claim.contained = [...(m.claim.contained ?? []), { resourceType: 'Organization', id: 'something-else' }];

    const error = applyAction(
      { type: 'removeServiceLines', match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99214' } },
      m
    );
    expect(error).toBeUndefined();
    const sharedId = (m.claim.contained ?? []).find((r) => r.resourceType === 'Practitioner')?.id;
    expect(m.claim.contained?.map((r) => r.id)).toEqual([sharedId, 'something-else']);
    expect(m.claim.item?.map((line) => line.extension?.[0]?.valueReference?.reference)).toEqual([
      `#${sharedId}`,
      `#${sharedId}`,
      'Practitioner/prac-1',
    ]);
  });

  it('drops every contained ordering provider when all lines are removed', () => {
    const m = makeModel();
    setClaimItemOrderingProviders(m.claim, [{ firstName: 'Jane', lastName: 'Outside' }]);
    expect(m.claim.contained).toHaveLength(1);

    applyAction({ type: 'removeServiceLines', match: { type: 'all' } }, m);
    expect(m.claim.contained).toBeUndefined();
  });

  it('removes all lines when the match is "all"', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    const error = applyAction({ type: 'removeServiceLines', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(m.claim.item).toBeUndefined();
    expect(m.claim.total?.value).toBe(0);
    expect(readField(m, 'serviceLineCount', 'claim')).toBe('0');
    expect(readField(m, 'cptCodes', 'claim')).toEqual([]);
  });

  it('adds a service line with every field specified and recomputes the total', () => {
    const m = makeModel();
    const error = applyAction(
      {
        type: 'addServiceLine',
        line: {
          cptCode: '87880',
          modifiers: 'QW, 59',
          units: '2',
          charges: '45.25',
          placeOfService: '11',
          serviceDate: '2026-02-02',
          diagnosisPointers: '1',
          revenueCode: '12345',
        },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(m.claim.item).toHaveLength(2);
    const added = m.claim.item![1];
    expect(added.sequence).toBe(2);
    expect(readServiceLineProperty(added, 'cptCode')).toBe('87880');
    expect(readServiceLineProperty(added, 'modifiers')).toEqual(['QW', '59']);
    expect(readServiceLineProperty(added, 'units')).toBe('2');
    expect(readServiceLineProperty(added, 'charges')).toBe('45.25');
    expect(readServiceLineProperty(added, 'placeOfService')).toBe('11');
    expect(readServiceLineProperty(added, 'serviceDate')).toBe('2026-02-02');
    expect(readServiceLineProperty(added, 'revenueCode')).toBe('12345');
    expect(added.diagnosisSequence).toEqual([1]);
    expect(m.claim.total?.value).toBe(170.75);
    expect(readField(m, 'billed', 'claim')).toBe('170.75');
  });

  it('points an added line at every claim diagnosis when diagnosisMode is "all"', () => {
    const m = makeModel();
    m.claim.diagnosis = [
      { sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } },
      { sequence: 2, diagnosisCodeableConcept: { coding: [{ code: 'R05' }] } },
      { sequence: 3, diagnosisCodeableConcept: { coding: [{ code: 'R50.9' }] } },
    ];
    const error = applyAction(
      { type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25', diagnosisMode: 'all' } },
      m
    );
    expect(error).toBeUndefined();
    expect(m.claim.item![1].diagnosisSequence).toEqual([1, 2, 3]);
  });

  it('points an added line at only the primary diagnosis when diagnosisMode is "primary"', () => {
    const m = makeModel();
    m.claim.diagnosis = [
      { sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } },
      { sequence: 2, diagnosisCodeableConcept: { coding: [{ code: 'R05' }] } },
    ];
    const error = applyAction(
      { type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25', diagnosisMode: 'primary' } },
      m
    );
    expect(error).toBeUndefined();
    expect(m.claim.item![1].diagnosisSequence).toEqual([1]);
  });

  it('defaults to the primary diagnosis when diagnosisMode is unset, and to specific pointers when only diagnosisPointers is set (legacy rules)', () => {
    const m1 = makeModel();
    m1.claim.diagnosis = [
      { sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } },
      { sequence: 2, diagnosisCodeableConcept: { coding: [{ code: 'R05' }] } },
    ];
    expect(applyAction({ type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25' } }, m1)).toBeUndefined();
    expect(m1.claim.item![1].diagnosisSequence).toEqual([1]);

    const m2 = makeModel();
    m2.claim.diagnosis = [
      { sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } },
      { sequence: 2, diagnosisCodeableConcept: { coding: [{ code: 'R05' }] } },
    ];
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25', diagnosisPointers: '2' } }, m2)
    ).toBeUndefined();
    expect(m2.claim.item![1].diagnosisSequence).toEqual([2]);
  });

  it('treats a blank diagnosisMode (a cleared Diagnoses picker) like an unset one', () => {
    const m = makeModel();
    m.claim.diagnosis = [
      { sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J06.9' }] } },
      { sequence: 2, diagnosisCodeableConcept: { coding: [{ code: 'R05' }] } },
    ];
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25', diagnosisMode: '' } }, m)
    ).toBeUndefined();
    expect(m.claim.item![1].diagnosisSequence).toEqual([1]);
  });

  it('rejects diagnosisMode "specific" with no pointers instead of silently falling back to the primary diagnosis', () => {
    const m = makeModel();
    expect(
      applyAction(
        { type: 'addServiceLine', line: { cptCode: '87880', charges: '45.25', diagnosisMode: 'specific' } },
        m
      )
    ).toContain('diagnosis pointers are required');
    expect(
      applyAction(
        {
          type: 'addServiceLine',
          line: { cptCode: '87880', charges: '45.25', diagnosisMode: 'specific', diagnosisPointers: '   ' },
        },
        m
      )
    ).toContain('diagnosis pointers are required');
    // The failed adds must not have appended anything.
    expect(m.claim.item).toHaveLength(1);
  });

  it('fills the claim editor defaults for blank optional fields on an added line', () => {
    const m = makeModel();
    m.claim.careTeam = [{ sequence: 1, provider: { reference: 'Practitioner/rp' } }];
    const error = applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30' } }, m);
    expect(error).toBeUndefined();
    const added = m.claim.item![1];
    expect(readServiceLineProperty(added, 'units')).toBe('1');
    // Inherited from the claim's first line.
    expect(readServiceLineProperty(added, 'serviceDate')).toBe('2026-01-05');
    // Points at the first diagnosis, and ties to the rendering provider, like the claim editor.
    expect(added.diagnosisSequence).toEqual([1]);
    expect(added.careTeamSequence).toEqual([1]);
    expect(readServiceLineProperty(added, 'modifiers')).toEqual([]);
    expect(readServiceLineProperty(added, 'placeOfService')).toBeUndefined();
  });

  it('fails adding a line without an inheritable service date or with invalid values', () => {
    const m = makeModel();
    m.claim.item = [];
    expect(applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30' } }, m)).toContain(
      'service date'
    );
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30', serviceDate: '2026-02-02' } }, m)
    ).toBeUndefined();
    expect(m.claim.item).toHaveLength(1);
    expect(m.claim.item![0].sequence).toBe(1);
    expect(m.claim.total?.value).toBe(30);

    expect(applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: 'abc' } }, m)).toContain('charges');
    expect(applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30', units: '0' } }, m)).toContain(
      'units'
    );
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30', diagnosisPointers: '3' } }, m)
    ).toContain('diagnosis pointer 3');
    // The failed adds must not have appended anything.
    expect(m.claim.item).toHaveLength(1);
  });

  it("adds a service line explicitly dated from the claim's first line's date", () => {
    const m = makeModel();
    expect(
      applyAction(
        {
          type: 'addServiceLine',
          line: { cptCode: '99050', charges: '30', serviceDate: { source: 'firstServiceLineDate' } },
        },
        m
      )
    ).toBeUndefined();
    expect(readServiceLineProperty(m.claim.item![1], 'serviceDate')).toBe('2026-01-05');

    m.claim.item = [];
    expect(
      applyAction(
        {
          type: 'addServiceLine',
          line: { cptCode: '99051', charges: '30', serviceDate: { source: 'firstServiceLineDate' } },
        },
        m
      )
    ).toContain('service date');
  });

  it('rejects invalid line place-of-service and service-date values instead of silently dropping them', () => {
    const m = makeModel();
    expect(
      applyAction(
        { type: 'updateServiceLines', match: { type: 'all' }, set: { property: 'placeOfService', value: '99x' } },
        m
      )
    ).toContain('placeOfService');
    expect(
      applyAction(
        { type: 'updateServiceLines', match: { type: 'all' }, set: { property: 'serviceDate', value: '02/02/2026' } },
        m
      )
    ).toContain('serviceDate');
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30', placeOfService: '99x' } }, m)
    ).toContain('place of service');
    expect(
      applyAction({ type: 'addServiceLine', line: { cptCode: '99050', charges: '30', serviceDate: '2026-2-2' } }, m)
    ).toContain('service date');
    // The failed actions must not have changed the claim's lines.
    expect(m.claim.item).toHaveLength(1);
    expect(readServiceLineProperty(m.claim.item![0], 'placeOfService')).toBe('20');
  });

  it('resolves firstServiceLineDate once, before mutating, even when the first line is among those updated', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    m.claim.item![1].servicedPeriod = { start: '2026-05-05' }; // give line 2 a distinct date to update from
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'all' }, // includes the first line itself
        set: { property: 'serviceDate', value: { source: 'firstServiceLineDate' } },
      },
      m
    );
    expect(error).toBeUndefined();
    // Both lines land on the *original* first line's date (2026-01-05), not a value from an
    // already-mutated line earlier in the iteration.
    expect(readServiceLineProperty(m.claim.item![0], 'serviceDate')).toBe('2026-01-05');
    expect(readServiceLineProperty(m.claim.item![1], 'serviceDate')).toBe('2026-01-05');
  });

  it('fails the whole update when firstServiceLineDate cannot be resolved (no existing lines)', () => {
    const m = makeModel();
    m.claim.item = [];
    const error = applyAction(
      {
        type: 'updateServiceLines',
        match: { type: 'all' },
        set: { property: 'serviceDate', value: { source: 'firstServiceLineDate' } },
      },
      m
    );
    expect(error).toContain('serviceDate');
    expect(error).toContain('no service date could be resolved');
    expect(m.claim.item).toEqual([]);
  });

  it('detects duplicate CPT codes and executes the canonical hold-on-duplicates rule', () => {
    const m = makeModel();
    expect(readField(m, 'duplicateCptCodes', 'claim')).toEqual([]);
    addLine(m, '99213'); // duplicates the fixture line's code
    addLine(m, '99214');
    expect(readField(m, 'duplicateCptCodes', 'claim')).toEqual(['99213']);
    expect(readField(m, 'serviceLineCount', 'claim')).toBe('3');

    const rule: BillingRule = {
      id: 'r-dup',
      name: 'Hold duplicate CPT billing',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'duplicateCptCodes', operator: 'exists' },
            outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: HOLD_TAG_NAME }] },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.held).toBe(true);
    expect(claimTags(m)).toContain(HOLD_TAG_NAME);
  });
});

describe('apply charge master prices action', () => {
  const makeChargeMaster = (
    kind: ChargeItemDefinitionDefault,
    date: string,
    prices: { code: string; amount: number; modifier?: string }[],
    over?: Partial<ChargeItemDefinition>
  ): ChargeItemDefinition => ({
    resourceType: 'ChargeItemDefinition',
    url: `urn:uuid:charge-master:${kind}:${date}`,
    title: `${kind} ${date}`,
    status: 'active',
    date,
    meta: { tag: [{ system: CHARGE_ITEM_DEFINITION_DEFAULT_SYSTEM, code: kind }] },
    propertyGroup: prices.map((price) => ({
      priceComponent: [
        {
          type: 'base' as const,
          code: { coding: [{ system: CPT_CODE_SYSTEM, code: price.code }] },
          amount: { value: price.amount, currency: 'USD' },
          ...(price.modifier ? { extension: [{ url: EXTENSION_URL_CPT_MODIFIER, valueCode: price.modifier }] } : {}),
        },
      ],
    })),
    ...over,
  });

  const addLine = (m: RulesEngineClaimModel, cptCode: string, charges: number, modifier?: string): void => {
    m.claim.item = [
      ...(m.claim.item ?? []),
      {
        sequence: (m.claim.item?.length ?? 0) + 1,
        productOrService: { coding: [{ code: cptCode }] },
        servicedPeriod: { start: '2026-01-05' },
        net: { value: charges, currency: 'USD' },
        ...(modifier ? { modifier: [{ coding: [{ code: modifier }] }] } : {}),
      },
    ];
  };

  const lineCharges = (m: RulesEngineClaimModel): (string | string[] | undefined)[] =>
    (m.claim.item ?? []).map((line) => readServiceLineProperty(line, 'charges'));

  it('re-prices matched lines from the insurance default (modifier-aware) and recomputes the total', () => {
    const m = makeModel(); // the fixture claim carries a real coverage -> insurance billing type
    addLine(m, '99214', 200, '25');
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-06-01', [
        { code: '99213', amount: 150 },
        { code: '99214', amount: 250, modifier: '25' },
      ]),
      makeChargeMaster('self-pay', '2025-06-01', [{ code: '99213', amount: 60 }]),
    ];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['150', '250']);
    expect(m.claim.total?.value).toBe(400);
  });

  it('re-prices matched lines with a fallthrough for a missing modifier match', () => {
    const m = makeModel(); // the fixture claim carries a real coverage -> insurance billing type
    addLine(m, '99214', 200, '25');
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-06-01', [
        { code: '99213', amount: 150 },
        { code: '99214', amount: 350 }, // no matching entry for 99214+25
      ]),
      makeChargeMaster('self-pay', '2025-06-01', [{ code: '99213', amount: 60 }]),
    ];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['150', '350']);
    expect(m.claim.total?.value).toBe(500);
  });

  it('prices only the lines matching the predicate', () => {
    const m = makeModel();
    addLine(m, '99214', 200);
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-06-01', [
        { code: '99213', amount: 150 },
        { code: '99214', amount: 250 },
      ]),
    ];
    const error = applyAction(
      {
        type: 'applyChargeMasterPrices',
        match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['150', '200']);
    expect(m.claim.total?.value).toBe(350);
  });

  it('selects the self-pay default when the claim carries no real coverage', () => {
    const m = makeModel();
    m.claim.insurance = [buildNoCoverageStub()];
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-06-01', [{ code: '99213', amount: 150 }]),
      makeChargeMaster('self-pay', '2025-06-01', [{ code: '99213', amount: 60 }]),
    ];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['60']);
  });

  it('selects the non-insurance default when appropriate', () => {
    const m = makeModel();
    m.claim.insurance = [buildNoCoverageStub()];
    m.claim.extension = [
      ...(m.claim.extension ?? []),
      { url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL, valueReference: { reference: 'Organization/some-org' } },
    ];
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-06-01', [{ code: '99213', amount: 150 }]),
      makeChargeMaster('non-insurance', '2025-06-01', [{ code: '99213', amount: 100 }]),
      makeChargeMaster('self-pay', '2025-06-01', [{ code: '99213', amount: 60 }]),
    ];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['100']);
  });

  it('selects the most recent charge master effective on or before the date of service', () => {
    const m = makeModel(); // fixture line's service date is 2026-01-05
    m.chargeMasters = [
      makeChargeMaster('insurance', '2025-01-01', [{ code: '99213', amount: 100 }]),
      makeChargeMaster('insurance', '2026-01-01', [{ code: '99213', amount: 120 }]),
      makeChargeMaster('insurance', '2026-02-01', [{ code: '99213', amount: 999 }]), // effective after DOS
      makeChargeMaster('insurance', '2026-01-04', [{ code: '99213', amount: 555 }], { status: 'retired' }),
    ];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['120']);
  });

  it('treats zero matching lines as a no-op, even with no charge masters loaded', () => {
    const m = makeModel();
    const before = JSON.stringify(m.claim);
    const error = applyAction(
      {
        type: 'applyChargeMasterPrices',
        match: { type: 'field', property: 'cptCode', operator: 'eq', value: '00000' },
      },
      m
    );
    expect(error).toBeUndefined();
    expect(JSON.stringify(m.claim)).toBe(before);
  });

  it('is a no-op when no applicable charge master exists, leaving the claim untouched', () => {
    const m = makeModel();
    const before = JSON.stringify(m.claim);
    expect(applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m)).toBeUndefined();
    // A charge master effective only after the date of service is not applicable either.
    m.chargeMasters = [makeChargeMaster('insurance', '2026-02-01', [{ code: '99213', amount: 100 }])];
    expect(applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m)).toBeUndefined();
    expect(JSON.stringify(m.claim)).toBe(before);
  });

  it('is a no-op when the claim has no date of service to select a charge master by', () => {
    const m = makeModel();
    delete m.claim.item![0].servicedPeriod;
    m.chargeMasters = [makeChargeMaster('insurance', '2025-01-01', [{ code: '99213', amount: 100 }])];
    const before = JSON.stringify(m.claim);
    expect(applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m)).toBeUndefined();
    expect(JSON.stringify(m.claim)).toBe(before);
  });

  it('prices the lines the charge master has entries for and leaves the rest unchanged', () => {
    const m = makeModel();
    addLine(m, '99999', 200); // no charge master entry for this code
    addLine(m, '99213', 90, '25'); // entry exists but only modifier-less -> matches against modifier-less entry
    m.chargeMasters = [makeChargeMaster('insurance', '2025-06-01', [{ code: '99213', amount: 150 }])];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['150', '200', '150']);
    expect(m.claim.total?.value).toBe(500);
  });

  it('skips a matched line with no CPT code instead of failing', () => {
    const m = makeModel();
    m.claim.item = [
      ...(m.claim.item ?? []),
      {
        sequence: 2,
        productOrService: { coding: [] },
        servicedPeriod: { start: '2026-01-05' },
        net: { value: 40, currency: 'USD' },
      },
    ];
    m.chargeMasters = [makeChargeMaster('insurance', '2025-06-01', [{ code: '99213', amount: 150 }])];
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(lineCharges(m)).toEqual(['150', '40']);
    expect(m.claim.total?.value).toBe(190);
  });

  it('leaves the claim untouched (including the total) when no matched line has an entry', () => {
    const m = makeModel();
    addLine(m, '99999', 200); // addLine does not recompute the fixture total, so a recompute would change it
    m.chargeMasters = [makeChargeMaster('insurance', '2025-06-01', [{ code: '90000', amount: 10 }])];
    const before = JSON.stringify(m.claim);
    const error = applyAction({ type: 'applyChargeMasterPrices', match: { type: 'all' } }, m);
    expect(error).toBeUndefined();
    expect(JSON.stringify(m.claim)).toBe(before);
  });

  it('never fails or holds via executeRule, even with no charge masters loaded', () => {
    const m = makeModel();
    const rule: BillingRule = {
      id: 'r-cm',
      name: 'Price from charge master',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: { type: 'actions', actions: [{ type: 'applyChargeMasterPrices', match: { type: 'all' } }] },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.error).toBeUndefined();
    expect(result.held).toBe(false);
    expect(result.appliedActions).toHaveLength(1);
  });
});

describe('copy member ID to group number action', () => {
  const PLAN = { system: 'http://terminology.hl7.org/CodeSystem/coverage-class', code: 'plan' };

  it("replaces the coverage's existing group number (class value), keeping the rest of the class entry", () => {
    const m = makeModel();
    m.coverages[0].subscriberId = 'WC-CLAIM-42';
    m.coverages[0].class = [
      { type: { coding: [PLAN] }, value: '123456', name: 'Acme WC' },
      { type: { coding: [{ code: 'group' }] }, value: 'OTHER' },
    ];
    expect(applyAction({ type: 'copyMemberIdToGroupNumber', insurance: 'primary' }, m)).toBeUndefined();
    expect(m.coverages[0].class).toEqual([
      { type: { coding: [PLAN] }, value: 'WC-CLAIM-42', name: 'Acme WC' },
      { type: { coding: [{ code: 'group' }] }, value: 'OTHER' },
    ]);
    expect(m.coverages[0].subscriberId).toBe('WC-CLAIM-42');
    expect(m.coverages[1].class).toBeUndefined();
  });

  it('creates a plan class entry when the coverage has none, targeting the chosen insurance position', () => {
    const m = makeModel();
    expect(applyAction({ type: 'copyMemberIdToGroupNumber', insurance: 'secondary' }, m)).toBeUndefined();
    expect(m.coverages[1].class).toEqual([{ type: { coding: [PLAN] }, value: 'MEM-456' }]);
    expect(m.coverages[0].class).toBeUndefined();
  });

  it('fails when the claim has no coverage at the position or the coverage has no member ID', () => {
    const m = makeModel();
    expect(applyAction({ type: 'copyMemberIdToGroupNumber', insurance: 'tertiary' }, m)).toMatch(
      /no tertiary insurance coverage/
    );
    m.coverages[0].subscriberId = '  ';
    m.coverages[0].class = [{ type: { coding: [PLAN] }, value: '123456' }];
    expect(applyAction({ type: 'copyMemberIdToGroupNumber', insurance: 'primary' }, m)).toMatch(/has no member ID/);
    expect(m.coverages[0].class).toEqual([{ type: { coding: [PLAN] }, value: '123456' }]);
  });

  it('fails the rule so the engine holds the claim', () => {
    const m = makeModel();
    m.coverages = [];
    const rule: BillingRule = {
      id: 'wc',
      name: 'WC claim number',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: { type: 'actions', actions: [{ type: 'copyMemberIdToGroupNumber', insurance: 'primary' }] },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.error).toMatch(/could not copy member ID to group number/);
    expect(result.appliedActions).toHaveLength(0);
  });
});

describe('provider/facility reference swap', () => {
  it("reads the working copy's source reference; copies without one read as absent", () => {
    const m = makeModel();
    expect(readField(m, 'billingProvider.ref', 'claim')).toBeUndefined();
    m.billingProvider!.extension = [
      { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Organization/org-src' } },
    ];
    expect(readField(m, 'billingProvider.ref', 'claim')).toBe('Organization/org-src');
    expect(readField(m, 'renderingProvider.ref', 'claim')).toBeUndefined();
    expect(readField(m, 'serviceFacility.ref', 'claim')).toBeUndefined();
  });

  it('swaps the billing provider to a fresh working copy of the picked reference resource', () => {
    const m = makeModel();
    const original: Organization = {
      resourceType: 'Organization',
      id: 'org-new',
      name: 'New Billing Group',
      meta: { tag: [{ system: PROVIDER_ROLE_TAG, code: 'billing' }] },
    };
    m.referenceResources = new Map([['Organization/org-new', original]]);

    expect(writeField(m, 'billingProvider.ref', 'Organization/org-new')).toBe(true);

    // The model slot holds a working copy of the original under a local placeholder id...
    const copy = m.billingProvider!;
    expect(copy).not.toBe(original);
    expect(copy.name).toBe('New Billing Group');
    expect(copy.id).toBeDefined();
    expect(copy.id).not.toBe('org-new');
    expect(copy.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);
    expect(copy.extension).toContainEqual({
      url: SOURCE_IDENTIFIER_SYSTEM,
      valueReference: { reference: 'Organization/org-new' },
    });
    expect(m.createdCopyIds?.has(copy.id!)).toBe(true);
    // ...and the claim points at it through the temporary urn, with a display name.
    expect(m.claim.provider).toEqual({ reference: `urn:uuid:${copy.id}`, display: 'New Billing Group' });

    // Later rules see and edit the new copy — never the original reference resource.
    expect(readField(m, 'billingProvider.ref', 'claim')).toBe('Organization/org-new');
    expect(writeField(m, 'billingProvider.lastName', 'Renamed Group')).toBe(true);
    expect(copy.name).toBe('Renamed Group');
    expect(original.name).toBe('New Billing Group');
  });

  it('re-points careTeam sequence 1 and every item when swapping the rendering provider', () => {
    const m = makeModel();
    m.claim.careTeam = [
      { sequence: 1, provider: { reference: 'Practitioner/old-copy' } },
      { sequence: 2, provider: { reference: 'Practitioner/referrer' } },
    ];
    m.claim.item![0].careTeamSequence = [2];
    const original: Practitioner = {
      resourceType: 'Practitioner',
      id: 'doc-2',
      name: [{ given: ['Nina'], family: 'Nguyen' }],
      meta: { tag: [{ system: PROVIDER_ROLE_TAG, code: 'rendering' }] },
    };
    m.referenceResources = new Map([['Practitioner/doc-2', original]]);

    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-2')).toBe(true);

    const copy = m.renderingProvider!;
    const seq1 = m.claim.careTeam!.find((member) => member.sequence === 1)!;
    expect(seq1.provider?.reference).toBe(`urn:uuid:${copy.id}`);
    expect(seq1.provider?.display).toBeDefined();
    expect(seq1.role?.coding?.[0]?.code).toBe('82');
    // The other care-team member survives, and every item points at sequence 1 plus what it had.
    expect(m.claim.careTeam).toHaveLength(2);
    expect(m.claim.item?.[0]?.careTeamSequence).toEqual([1, 2]);
  });

  it('swaps the service facility and supersedes an earlier pending copy in the same run', () => {
    const m = makeModel();
    const facilityA: Location = { resourceType: 'Location', id: 'loc-a', name: 'Clinic A' };
    const facilityB: Location = { resourceType: 'Location', id: 'loc-b', name: 'Clinic B' };
    m.referenceResources = new Map([
      ['Location/loc-a', facilityA],
      ['Location/loc-b', facilityB],
    ]);

    expect(writeField(m, 'serviceFacility.ref', 'Location/loc-a')).toBe(true);
    const firstCopyId = m.serviceFacility!.id!;
    expect(writeField(m, 'serviceFacility.ref', 'Location/loc-b')).toBe(true);

    expect(m.claim.facility?.reference).toBe(`urn:uuid:${m.serviceFacility!.id}`);
    expect(m.claim.facility?.display).toBe('Clinic B');
    // Only the surviving copy is pending creation — the superseded one must never be POSTed.
    expect(m.createdCopyIds?.has(firstCopyId)).toBe(false);
    expect(m.createdCopyIds?.size).toBe(1);
  });

  it('fails the write when the reference is missing, type-mismatched, or empty', () => {
    const m = makeModel();
    expect(writeField(m, 'billingProvider.ref', 'Organization/nope')).toBe(false); // nothing prefetched
    m.referenceResources = new Map<string, Practitioner | Organization | Location>([
      ['Location/loc-1', { resourceType: 'Location', id: 'loc-1', name: 'Clinic' }],
      ['Practitioner/doc-1', { resourceType: 'Practitioner', id: 'doc-1' }],
    ]);
    expect(writeField(m, 'billingProvider.ref', 'Location/loc-1')).toBe(false); // a facility is not a provider
    expect(writeField(m, 'serviceFacility.ref', 'Practitioner/doc-1')).toBe(false); // a provider is not a facility
    expect(writeField(m, 'renderingProvider.ref', '')).toBe(false); // no "clear the provider"
    expect(m.createdCopyIds).toBeUndefined();
    expect(m.claim.provider).toEqual({});
  });
});

describe('referring / ordering / supervising providers', () => {
  const DN = 'DN';
  const roleCode = (m: RulesEngineClaimModel, sequence: number): string | undefined =>
    m.claim.careTeam?.find((member) => member.sequence === sequence)?.role?.coding?.[0]?.code;

  // A claim whose rendering provider is a working copy of Practitioner/doc-src, on careTeam 1 and 2.
  const withRendering = (): RulesEngineClaimModel => {
    const m = makeModel();
    m.renderingProvider = {
      ...m.renderingProvider!,
      id: 'rendering-copy',
      extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Practitioner/doc-src' } }],
    };
    m.claim.careTeam = [
      { sequence: 1, provider: { reference: 'Practitioner/rendering-copy', display: 'Smith' } },
      { sequence: 2, provider: { reference: 'Practitioner/rendering-copy', display: 'Smith' } },
    ];
    return m;
  };
  const referrer: Practitioner = {
    resourceType: 'Practitioner',
    id: 'doc-ref',
    name: [{ given: ['Rita'], family: 'Referrer' }],
    meta: { tag: [{ system: PROVIDER_ROLE_TAG, code: 'rendering' }] },
  };

  it.each(CARE_TEAM_PROVIDER_FIELD_IDS)('%s reads empty when the claim has no such member', (fieldId) => {
    expect(readField(withRendering(), fieldId, 'claim')).toBeUndefined();
  });

  it('points a role at a provider from the list, referenced as-is, after the rendering members', () => {
    const m = withRendering();
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);

    expect(writeField(m, 'referringProvider.ref', 'Practitioner/doc-ref')).toBe(true);

    const member = getClaimCareTeamRoleMember(m.claim, 'referring')!;
    expect(member.sequence).toBe(3);
    expect(member.provider).toEqual({ reference: 'Practitioner/doc-ref', display: 'Referrer, Rita' });
    expect(roleCode(m, 3)).toBe(DN);
    expect(m.createdCopyIds).toBeUndefined(); // no working copy
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-ref');
    // The rendering provider is untouched.
    expect(getClaimRenderingCareTeamMember(m.claim)?.provider?.reference).toBe('Practitioner/rendering-copy');
  });

  // The role's own working copy, and the urn its care team member points at.
  const roleCopy = (m: RulesEngineClaimModel, role: ClaimCareTeamRole): Practitioner => m.careTeamRoleProviders![role]!;
  const roleRef = (m: RulesEngineClaimModel, role: ClaimCareTeamRole): string | undefined =>
    getClaimCareTeamRoleMember(m.claim, role)?.provider?.reference;
  const npiOf = (p: Practitioner | Organization | undefined): string | undefined =>
    p?.identifier?.find((identifier) => identifier.system === FHIR_IDENTIFIER_NPI)?.value;

  it("points a role at its own snapshot of the claim's rendering working copy", () => {
    const m = withRendering();

    expect(writeField(m, 'supervisingProvider.ref', { source: 'renderingProvider' })).toBe(true);
    expect(writeField(m, 'orderingProvider.ref', { source: 'renderingProvider' })).toBe(true);

    const supervising = roleCopy(m, 'supervising');
    expect(getClaimCareTeamRoleMember(m.claim, 'supervising')?.provider).toEqual({
      reference: `urn:uuid:${supervising.id}`,
      display: 'Smith',
    });
    expect(supervising.id).not.toBe('rendering-copy');
    expect(supervising.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);
    expect(copySourceRef(supervising)).toBe('Practitioner/doc-src');
    expect(m.createdCopyIds?.has(supervising.id!)).toBe(true);
    expect(roleCopy(m, 'ordering').id).not.toBe(supervising.id); // each role gets its own snapshot
    expect(roleCode(m, 3)).toBe('DQ');
    expect(roleCode(m, 4)).toBe('DK');
    expect(readField(m, 'supervisingProvider.ref', 'claim')).toBe('Practitioner/doc-src');
    expect(readField(m, 'orderingProvider.ref', 'claim')).toBe('Practitioner/doc-src');
  });

  it("carries the claim's edits to the rendering working copy into the role's snapshot", () => {
    const m = withRendering();
    expect(writeField(m, 'renderingProvider.npi', '1234567893')).toBe(true);
    expect(writeField(m, 'renderingProvider.lastName', 'Smyth')).toBe(true);

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    expect(npiOf(roleCopy(m, 'referring'))).toBe('1234567893');
    expect(roleCopy(m, 'referring').name?.[0]?.family).toBe('Smyth');
    expect(getClaimCareTeamRoleMember(m.claim, 'referring')?.provider?.display).toBe('Smyth');
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-src');
  });

  it('snapshots a rendering provider an earlier action swapped in this run, keeping its source', () => {
    const m = withRendering();
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);
    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-ref')).toBe(true);

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    expect(roleRef(m, 'referring')).toBe(`urn:uuid:${roleCopy(m, 'referring').id}`);
    expect(roleCopy(m, 'referring').id).not.toBe(m.renderingProvider!.id);
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-ref');
  });

  it('keeps reading a role taken from rendering as that provider after rendering changes', () => {
    const m = withRendering();
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);
    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);
    const snapshot = roleCopy(m, 'referring');

    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-ref')).toBe(true);

    expect(readField(m, 'renderingProvider.ref', 'claim')).toBe('Practitioner/doc-ref');
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-src');
    expect(roleCopy(m, 'referring')).toBe(snapshot);
    expect(m.createdCopyIds?.has(snapshot.id!)).toBe(true);
  });

  it("keeps the role's snapshot when a later swap in the same run supersedes the rendering copy", () => {
    const other: Practitioner = { ...referrer, id: 'doc-other', name: [{ given: ['Otto'], family: 'Other' }] };
    const m = withRendering();
    m.referenceResources = new Map([
      ['Practitioner/doc-ref', referrer],
      ['Practitioner/doc-other', other],
    ]);
    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-ref')).toBe(true);
    const supersededCopyId = m.renderingProvider!.id!;
    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-other')).toBe(true);

    // The superseded rendering copy is never created, so nothing on the claim may point at its urn;
    // the role's snapshot is still created, and the role's member points at it.
    expect(m.createdCopyIds?.has(supersededCopyId)).toBe(false);
    const references = (m.claim.careTeam ?? []).map((member) => member.provider.reference);
    expect(references).not.toContain(`urn:uuid:${supersededCopyId}`);
    expect(m.createdCopyIds?.has(roleCopy(m, 'referring').id!)).toBe(true);
    expect(roleRef(m, 'referring')).toBe(`urn:uuid:${roleCopy(m, 'referring').id}`);
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-ref');
    expect(readField(m, 'renderingProvider.ref', 'claim')).toBe('Practitioner/doc-other');
  });

  it("drops a role's pending snapshot when the role is set again, picked from the list, or cleared", () => {
    const m = withRendering();
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);
    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);
    const first = roleCopy(m, 'referring').id!;

    // Taking the same rendering provider again keeps the pending snapshot.
    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);
    expect(roleCopy(m, 'referring').id).toBe(first);
    expect(m.createdCopyIds?.size).toBe(1);

    // After a rendering swap, the role's snapshot of the old provider is superseded by a new one.
    expect(writeField(m, 'renderingProvider.ref', 'Practitioner/doc-ref')).toBe(true);
    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);
    const second = roleCopy(m, 'referring').id!;
    expect(second).not.toBe(first);
    expect(m.createdCopyIds?.has(first)).toBe(false);
    expect(m.createdCopyIds?.has(second)).toBe(true);

    expect(writeField(m, 'referringProvider.ref', 'Practitioner/doc-ref')).toBe(true);
    expect(m.createdCopyIds?.has(second)).toBe(false);
    expect(m.careTeamRoleProviders?.referring).toBeUndefined();
    expect(roleRef(m, 'referring')).toBe('Practitioner/doc-ref');

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);
    const third = roleCopy(m, 'referring').id!;
    expect(writeField(m, 'referringProvider.ref', '')).toBe(true);
    expect(m.createdCopyIds?.has(third)).toBe(false);
    expect(m.careTeamRoleProviders?.referring).toBeUndefined();
  });

  // A claim saved by an earlier run: its referring member points at a persisted snapshot of the
  // rendering provider, as loadCareTeamRoleProviders loads it (server meta, server key order).
  const withSavedReferringSnapshot = (): RulesEngineClaimModel => {
    const m = withRendering();
    const { meta: _meta, ...content } = prepareWorkingCopy<Practitioner>(
      m.renderingProvider as Practitioner,
      'doc-src'
    );
    m.careTeamRoleProviders = {
      referring: {
        resourceType: 'Practitioner',
        id: 'referring-copy',
        meta: { versionId: '3', lastUpdated: '2026-12-01T00:00:00Z', tag: [BILLING_WORKING_COPY_TAG] },
        ...Object.fromEntries(Object.entries(content).reverse()),
      } as Practitioner,
    };
    m.claim.careTeam!.push({
      sequence: 3,
      provider: { reference: 'Practitioner/referring-copy', display: 'Smith' },
      role: {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-referring-provider-type', code: DN },
        ],
      },
    });
    return m;
  };

  it("keeps a saved role's snapshot untouched when the rendering provider has not changed", () => {
    const m = withSavedReferringSnapshot();
    const before = structuredClone({ copy: roleCopy(m, 'referring'), careTeam: m.claim.careTeam });

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    expect(m.createdCopyIds).toBeUndefined(); // no new copy minted
    expect(JSON.stringify(roleCopy(m, 'referring'))).toBe(JSON.stringify(before.copy));
    expect(JSON.stringify(m.claim.careTeam)).toBe(JSON.stringify(before.careTeam));
  });

  it("refreshes a saved role's snapshot in place when the rendering provider changed", () => {
    const m = withSavedReferringSnapshot();
    expect(writeField(m, 'renderingProvider.lastName', 'Smyth')).toBe(true);
    expect(writeField(m, 'renderingProvider.npi', '1234567893')).toBe(true);

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    const copy = roleCopy(m, 'referring');
    expect(m.createdCopyIds).toBeUndefined();
    expect(copy.id).toBe('referring-copy');
    expect(copy.meta?.versionId).toBe('3');
    expect(copy.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);
    expect(copy.name?.[0]?.family).toBe('Smyth');
    expect(npiOf(copy)).toBe('1234567893');
    expect(copySourceRef(copy)).toBe('Practitioner/doc-src');
    expect(getClaimCareTeamRoleMember(m.claim, 'referring')?.provider).toEqual({
      reference: 'Practitioner/referring-copy',
      display: 'Smyth',
    });
  });

  it("mints a new snapshot when a saved role's snapshot is of a different practitioner", () => {
    const m = withSavedReferringSnapshot();
    m.careTeamRoleProviders!.referring!.extension = [
      { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Practitioner/doc-old' } },
    ];

    expect(writeField(m, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(true);

    const copy = roleCopy(m, 'referring');
    expect(copy.id).not.toBe('referring-copy');
    expect(m.createdCopyIds?.has(copy.id!)).toBe(true);
    expect(roleRef(m, 'referring')).toBe(`urn:uuid:${copy.id}`);
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-src');
  });

  it("reads a saved role pointing at its loaded snapshot as the snapshot's source", () => {
    const m = withRendering();
    m.careTeamRoleProviders = {
      referring: {
        resourceType: 'Practitioner',
        id: 'referring-copy',
        meta: { tag: [BILLING_WORKING_COPY_TAG] },
        extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Practitioner/doc-old' } }],
      },
    };
    m.claim.careTeam!.push({
      sequence: 3,
      provider: { reference: 'Practitioner/referring-copy' },
      role: {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-referring-provider-type', code: DN },
        ],
      },
    });

    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-old');
  });

  it('replaces an existing member of the role, and an empty value removes it', () => {
    const m = withRendering();
    m.claim.careTeam!.push({
      sequence: 3,
      provider: { reference: 'Practitioner/old' },
      role: {
        coding: [
          { system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-referring-provider-type', code: DN },
        ],
      },
    });
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);

    expect(writeField(m, 'referringProvider.ref', 'Practitioner/doc-ref')).toBe(true);
    expect(m.claim.careTeam!.filter((member) => member.role?.coding?.[0]?.code === DN)).toHaveLength(1);
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-ref');

    expect(writeField(m, 'referringProvider.ref', '')).toBe(true);
    expect(getClaimCareTeamRoleMember(m.claim, 'referring')).toBeUndefined();
    expect(m.claim.careTeam).toHaveLength(2);
  });

  it('never mistakes a role member for the rendering provider on a claim without one', () => {
    const m = makeModel();
    m.renderingProvider = undefined;
    m.referenceResources = new Map([['Practitioner/doc-ref', referrer]]);

    expect(writeField(m, 'referringProvider.ref', 'Practitioner/doc-ref')).toBe(true);

    expect(m.claim.careTeam?.[0]?.sequence).toBe(3);
    expect(getClaimRenderingCareTeamMember(m.claim)).toBeUndefined();
  });

  it('fails the write for a missing or organization provider, or without an individual rendering provider', () => {
    const m = withRendering();
    expect(writeField(m, 'referringProvider.ref', 'Practitioner/doc-ref')).toBe(false); // nothing prefetched
    m.referenceResources = new Map<string, Practitioner | Organization | Location>([
      ['Organization/org-1', { resourceType: 'Organization', id: 'org-1', name: 'Group' }],
    ]);
    expect(writeField(m, 'referringProvider.ref', 'Organization/org-1')).toBe(false);

    const orgRendering = withRendering();
    orgRendering.renderingProvider = { resourceType: 'Organization', id: 'rendering-copy', name: 'Group' };
    expect(writeField(orgRendering, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(false);

    const noRendering = makeModel();
    noRendering.renderingProvider = undefined;
    expect(writeField(noRendering, 'referringProvider.ref', { source: 'renderingProvider' })).toBe(false);

    // A derived source on a field that doesn't take one has no writer.
    expect(writeField(withRendering(), 'billingProvider.ref', { source: 'renderingProvider' })).toBe(false);
    expect(m.claim.careTeam).toHaveLength(2);
  });

  it('runs as a rule action, conditioned on the role being empty', () => {
    const m = withRendering();
    const rule: BillingRule = {
      id: 'r1',
      name: 'Referring = rendering',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'referringProvider.ref', operator: 'notExists' },
            outcome: {
              type: 'actions',
              actions: [{ type: 'setField', field: 'referringProvider.ref', value: { source: 'renderingProvider' } }],
            },
          },
        ],
      },
    };

    const result = executeRule(rule, m);
    expect(result.error).toBeUndefined();
    expect(result.held).toBe(false);
    expect(result.appliedActions).toHaveLength(1);
    expect(getClaimCareTeamRoleMember(m.claim, 'referring')?.provider?.reference).toBe(
      `urn:uuid:${m.careTeamRoleProviders?.referring?.id}`
    );
    expect(readField(m, 'referringProvider.ref', 'claim')).toBe('Practitioner/doc-src');
    // A second run sees the role filled and changes nothing.
    const before = structuredClone(m.claim.careTeam);
    expect(executeRule(rule, m).appliedActions).toHaveLength(0);
    expect(m.claim.careTeam).toEqual(before);
  });
});

describe('non-insurance payer field', () => {
  const nioOrg: Organization = { resourceType: 'Organization', id: 'nio-1', name: 'Acme Trucking' };
  const nioTags = (m: RulesEngineClaimModel): string[] =>
    (m.claim.meta?.tag ?? [])
      .filter((t) => t.system === CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM)
      .map((t) => t.code as string);

  it('reads the stamped extension as the organization id, absent when unstamped', () => {
    const m = makeModel();
    expect(readField(m, 'nonInsurancePayerId', 'claim')).toBeUndefined();
    m.claim.extension = [
      ...(m.claim.extension ?? []),
      {
        url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
        valueReference: { reference: 'Organization/nio-1', display: 'Acme Trucking' },
      },
    ];
    expect(readField(m, 'nonInsurancePayerId', 'claim')).toBe('nio-1');
  });

  it('stamps the extension + searchable tag from the prefetched organization, replacing a previous payer', () => {
    const m = makeModel();
    m.nioOrganizations = new Map([
      ['nio-1', nioOrg],
      ['nio-2', { resourceType: 'Organization', id: 'nio-2', name: 'Beta Fleet' }],
    ]);

    expect(writeField(m, 'nonInsurancePayerId', 'nio-1')).toBe(true);
    expect(m.claim.extension).toContainEqual({
      url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
      valueReference: { reference: 'Organization/nio-1', display: 'Acme Trucking' },
    });
    expect(nioTags(m)).toEqual(['nio-1']);
    expect(readField(m, 'nonInsurancePayerId', 'claim')).toBe('nio-1');

    expect(writeField(m, 'nonInsurancePayerId', 'nio-2')).toBe(true);
    const stamps = (m.claim.extension ?? []).filter((ext) => ext.url === CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL);
    expect(stamps).toEqual([
      {
        url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
        valueReference: { reference: 'Organization/nio-2', display: 'Beta Fleet' },
      },
    ]);
    expect(nioTags(m)).toEqual(['nio-2']);
  });

  it('clears the extension and tag on an empty value, keeping other extensions and tags', () => {
    const m = makeModel();
    m.claim.meta = { tag: [{ system: CLAIM_TAG_SYSTEM, code: 'VIP' }] };
    m.nioOrganizations = new Map([['nio-1', nioOrg]]);
    expect(writeField(m, 'nonInsurancePayerId', 'nio-1')).toBe(true);
    const otherExtensions = (m.claim.extension ?? []).filter(
      (ext) => ext.url !== CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL
    );

    // Clearing needs no prefetched organization — an empty value always succeeds.
    m.nioOrganizations = undefined;
    expect(writeField(m, 'nonInsurancePayerId', '')).toBe(true);
    expect(m.claim.extension).toEqual(otherExtensions);
    expect(readField(m, 'nonInsurancePayerId', 'claim')).toBeUndefined();
    expect(nioTags(m)).toEqual([]);
    expect(claimTags(m)).toEqual(['VIP']);

    // A claim whose only extension was the stamp ends with none at all.
    const bare = makeModel();
    bare.claim.extension = undefined;
    bare.nioOrganizations = new Map([['nio-1', nioOrg]]);
    expect(writeField(bare, 'nonInsurancePayerId', 'nio-1')).toBe(true);
    expect(writeField(bare, 'nonInsurancePayerId', '')).toBe(true);
    expect(bare.claim.extension).toBeUndefined();
  });

  it('fails the write when the organization was not prefetched (missing or not an NIO)', () => {
    const m = makeModel();
    const before = structuredClone(m.claim);
    expect(writeField(m, 'nonInsurancePayerId', 'nio-1')).toBe(false); // nothing prefetched
    m.nioOrganizations = new Map([['nio-1', nioOrg]]);
    expect(writeField(m, 'nonInsurancePayerId', 'nio-other')).toBe(false);
    expect(m.claim).toEqual(before);
  });
});

describe('custom insurance organization payers', () => {
  // Custom insurance organizations are plain FHIR Organizations referenced directly
  // (Organization/{id}), unlike RCM payers, which are referenced by payer URL.
  const CUSTOM_ORG_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const OTHER_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const customOrg: Organization = {
    resourceType: 'Organization',
    id: CUSTOM_ORG_ID,
    name: 'Local Health Plan',
    type: [{ coding: [{ system: NIO_ORGANIZATION_KIND_SYSTEM, code: CUSTOM_INSURANCE_ORG_KIND_CODE }] }],
  };
  const withCustomOrgs = (m: RulesEngineClaimModel): RulesEngineClaimModel => {
    m.customInsuranceOrganizations = new Map([[CUSTOM_ORG_ID, customOrg]]);
    return m;
  };

  it('reads a custom insurance organization payor as its organization id', () => {
    const m = makeModel();
    m.coverages[0].payor = [{ reference: `Organization/${CUSTOM_ORG_ID}` }];
    m.coverages[1].payor = [{ reference: `Organization/${CUSTOM_ORG_ID}` }];
    expect(readField(m, 'payerId', 'claim')).toBe(CUSTOM_ORG_ID);
    expect(readField(m, 'insurance.payerId', 'claim')).toBe(CUSTOM_ORG_ID);
    expect(readField(m, 'secondaryInsurance.payerId', 'claim')).toBe(CUSTOM_ORG_ID);
  });

  it('matches conditions on a custom insurance organization id', () => {
    const m = makeModel();
    m.coverages[0].payor = [{ reference: `Organization/${CUSTOM_ORG_ID}` }];
    expect(
      evaluateCondition({ type: 'field', field: 'payerId', operator: 'eq', value: CUSTOM_ORG_ID }, 'claim', m)
    ).toBe(true);
    expect(
      evaluateCondition(
        { type: 'field', field: 'payerId', operator: 'in', value: ['123456', CUSTOM_ORG_ID] },
        'claim',
        m
      )
    ).toBe(true);
    expect(
      evaluateCondition({ type: 'field', field: 'payerId', operator: 'neq', value: CUSTOM_ORG_ID }, 'claim', m)
    ).toBe(false);
    expect(evaluateCondition({ type: 'field', field: 'payerId', operator: 'eq', value: '123456' }, 'claim', m)).toBe(
      false
    );
  });

  it('sets the primary payer to a prefetched custom insurance organization by direct reference', () => {
    const m = withCustomOrgs(makeModel());
    expect(writeField(m, 'payerId', CUSTOM_ORG_ID)).toBe(true);
    expect(m.coverages[0].payor).toEqual([{ reference: `Organization/${CUSTOM_ORG_ID}` }]);
    expect(m.claim.insurer).toEqual({ reference: `Organization/${CUSTOM_ORG_ID}` });
    expect(readField(m, 'payerId', 'claim')).toBe(CUSTOM_ORG_ID);
  });

  it('sets a non-focal slot to a custom insurance organization without touching the insurer', () => {
    const m = withCustomOrgs(makeModel());
    m.claim.insurer = { reference: getPayerUrl('123456') };
    expect(writeField(m, 'secondaryInsurance.payerId', CUSTOM_ORG_ID)).toBe(true);
    expect(m.coverages[1].payor).toEqual([{ reference: `Organization/${CUSTOM_ORG_ID}` }]);
    expect(m.claim.insurer).toEqual({ reference: getPayerUrl('123456') });
    expect(readField(m, 'secondaryInsurance.payerId', 'claim')).toBe(CUSTOM_ORG_ID);
    expect(readField(m, 'payerId', 'claim')).toBe('123456');
  });

  it('writes an id that is not a prefetched custom insurance organization as an RCM payer URL', () => {
    const m = withCustomOrgs(makeModel());
    expect(writeField(m, 'payerId', OTHER_UUID)).toBe(true);
    expect(m.coverages[0].payor).toEqual([{ reference: getPayerUrl(OTHER_UUID) }]);
    expect(m.claim.insurer).toEqual({ reference: getPayerUrl(OTHER_UUID) });
  });

  it('resolves a custom insurance organization id padded with whitespace', () => {
    const m = withCustomOrgs(makeModel());
    expect(writeField(m, 'payerId', ` ${CUSTOM_ORG_ID} `)).toBe(true);
    expect(m.coverages[0].payor).toEqual([{ reference: `Organization/${CUSTOM_ORG_ID}` }]);
  });

  it('fails to set a payer to a deleted (inactive) custom insurance organization, leaving the claim untouched', () => {
    const m = makeModel();
    m.customInsuranceOrganizations = new Map([[CUSTOM_ORG_ID, { ...customOrg, active: false }]]);
    const before = structuredClone({ claim: m.claim, coverages: m.coverages });
    expect(writeField(m, 'payerId', CUSTOM_ORG_ID)).toBe(false);
    expect(writeField(m, 'secondaryInsurance.payerId', CUSTOM_ORG_ID)).toBe(false);
    expect({ claim: m.claim, coverages: m.coverages }).toEqual(before);
  });

  it('fails the rule (so the engine holds the claim) when it sets a deleted custom insurance organization', () => {
    const m = makeModel();
    m.customInsuranceOrganizations = new Map([[CUSTOM_ORG_ID, { ...customOrg, active: false }]]);
    const rule: BillingRule = {
      id: 'r-deleted',
      name: 'To deleted org',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'payerId', value: CUSTOM_ORG_ID }] },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.error).toMatch(/could not set "payerId"/);
    expect(result.appliedActions).toEqual([]);
    expect(m.coverages[0].payor).toEqual([{ reference: getPayerUrl('123456') }]);
  });

  it('remaps an RCM payer to a custom insurance organization and back through rules', () => {
    const m = withCustomOrgs(makeModel());
    const remap = (from: string, to: string): BillingRule => ({
      id: `r-${from}`,
      name: `Remap ${from}`,
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'payerId', operator: 'eq', value: from },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'payerId', value: to }] },
          },
        ],
      },
    });

    expect(executeRule(remap('123456', CUSTOM_ORG_ID), m).held).toBe(false);
    expect(m.coverages[0].payor?.[0]?.reference).toBe(`Organization/${CUSTOM_ORG_ID}`);

    expect(executeRule(remap(CUSTOM_ORG_ID, '999999'), m).held).toBe(false);
    expect(m.coverages[0].payor?.[0]?.reference).toBe(getPayerUrl('999999'));
    expect(m.claim.insurer?.reference).toBe(getPayerUrl('999999'));
  });

  it('collects only payer-field setField values for prefetching', () => {
    const rule: BillingRule = {
      id: 'r-collect',
      name: 'Collect',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'setField', field: 'payerId', value: CUSTOM_ORG_ID },
                { type: 'setField', field: 'secondaryInsurance.payerId', value: ` ${CUSTOM_ORG_ID} ` },
                { type: 'setField', field: 'tertiaryInsurance.payerId', value: '999999' },
                { type: 'setField', field: 'nonInsurancePayerId', value: OTHER_UUID },
              ],
            },
          },
        ],
      },
    };
    expect(collectSetPayerIds(rule)).toEqual([CUSTOM_ORG_ID, '999999']);
  });
});

describe('primary coverage from patient swap', () => {
  // The reference patient's coverages as the engine's loadPatientCoverageContext assembles them:
  // primary held through a standalone policy holder, workers comp held by the patient (Self).
  const makeCoverageContext = (): NonNullable<RulesEngineClaimModel['patientCoverageContext']> => {
    const primarySource: Coverage = {
      resourceType: 'Coverage',
      id: 'cov-src-primary',
      status: 'active',
      beneficiary: { reference: 'Patient/src-patient' },
      subscriber: { reference: 'RelatedPerson/rp-src' },
      subscriberId: 'PRIM-001',
      payor: [{ reference: getPayerUrl('111222') }],
      class: [{ type: { coding: [{ code: 'plan' }] }, value: '111222', name: 'Prime Health' }],
    };
    const wcSource: Coverage = {
      resourceType: 'Coverage',
      id: 'cov-src-wc',
      status: 'active',
      beneficiary: { reference: 'Patient/src-patient' },
      subscriber: { reference: 'Patient/src-patient' },
      subscriberId: 'WC-789',
      payor: [{ reference: getPayerUrl('999001') }],
      class: [{ type: { coding: [{ code: 'plan' }] }, value: '999001', name: 'WorkSafe' }],
    };
    const rpSource: RelatedPerson = {
      resourceType: 'RelatedPerson',
      id: 'rp-src',
      patient: { reference: 'Patient/src-patient' },
      name: [{ given: ['Sam'], family: 'Guardian' }],
      birthDate: '1975-02-02',
      gender: 'male',
    };
    return {
      byType: {
        primary: { coverage: primarySource, subscriber: rpSource },
        workersComp: { coverage: wcSource },
      },
      typeByCoverageRef: new Map<string, BillingInsuranceType>([
        ['Coverage/cov-src-primary', 'primary'],
        ['Coverage/cov-src-wc', 'workersComp'],
      ]),
    };
  };

  it('reads the slot the primary coverage was copied from; absent without a source or context', () => {
    const m = makeModel();
    m.patientCoverageContext = makeCoverageContext();
    // The claim's primary coverage carries no source stamp yet.
    expect(readField(m, 'insurance.coverageFromPatient', 'claim')).toBeUndefined();
    m.coverages[0].extension = [
      { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Coverage/cov-src-wc' } },
    ];
    expect(readField(m, 'insurance.coverageFromPatient', 'claim')).toBe('workersComp');
    // A source that no longer occupies a slot on the patient reads as absent.
    m.coverages[0].extension = [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Coverage/cov-gone' } }];
    expect(readField(m, 'insurance.coverageFromPatient', 'claim')).toBeUndefined();
    // Without the prefetched context (no rule referenced the field, or no reference patient).
    m.coverages[0].extension = [
      { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Coverage/cov-src-wc' } },
    ];
    m.patientCoverageContext = undefined;
    expect(readField(m, 'insurance.coverageFromPatient', 'claim')).toBeUndefined();
  });

  it("swaps the primary coverage to a fresh working copy of the patient's coverage (self policy holder)", () => {
    const m = makeModel();
    m.patientCoverageContext = makeCoverageContext();
    const original = m.patientCoverageContext.byType.workersComp!.coverage;

    expect(writeField(m, 'insurance.coverageFromPatient', 'workersComp')).toBe(true);

    // The model's primary slot holds a working copy of the patient's coverage under a placeholder id...
    const copy = m.coverages[0];
    expect(copy).not.toBe(original);
    expect(copy.id).toBeDefined();
    expect(copy.id).not.toBe('cov-src-wc');
    expect(copy.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);
    expect(copy.extension).toContainEqual({
      url: SOURCE_IDENTIFIER_SYSTEM,
      valueReference: { reference: 'Coverage/cov-src-wc' },
    });
    expect(m.createdCopyIds?.has(copy.id!)).toBe(true);
    // ...re-pointed at the claim's working-copy patient, like the claim editor's attach.
    expect(copy.beneficiary).toEqual({ reference: 'Patient/p1' });
    expect(copy.subscriber).toEqual({ reference: 'Patient/p1' });
    expect(copy.subscriberId).toBe('WC-789');
    // The original reference coverage is untouched.
    expect(original.beneficiary).toEqual({ reference: 'Patient/src-patient' });

    // The claim's focal entry points at the copy through the temporary urn with a payer display,
    // the secondary entry survives, and the insurer follows the new coverage's payor.
    expect(m.claim.insurance).toEqual([
      {
        sequence: 1,
        focal: true,
        coverage: { reference: `urn:uuid:${copy.id}`, display: 'WorkSafe (999001)' },
      },
      { sequence: 2, focal: false, coverage: { reference: 'Coverage/cov-secondary' } },
    ]);
    expect(m.claim.insurer).toEqual({ reference: getPayerUrl('999001'), display: 'WorkSafe (999001)' });

    // The swapped-out primary's policy-holder copy leaves the model with it.
    expect(m.subscribers).toEqual([]);

    // Later rules read and edit the new copy — never the original.
    expect(readField(m, 'insurance.coverageFromPatient', 'claim')).toBe('workersComp');
    expect(readField(m, 'insurance.memberId', 'claim')).toBe('WC-789');
    expect(writeField(m, 'insurance.memberId', 'WC-NEW')).toBe(true);
    expect(copy.subscriberId).toBe('WC-NEW');
    expect(original.subscriberId).toBe('WC-789');
  });

  it('copies the standalone policy holder and resolves it for later policy-holder rules', () => {
    const m = makeModel();
    m.patientCoverageContext = makeCoverageContext();
    const rpOriginal = m.patientCoverageContext.byType.primary!.subscriber!;

    expect(writeField(m, 'insurance.coverageFromPatient', 'primary')).toBe(true);

    // The policy holder was copied alongside the coverage and re-pointed at the claim's patient;
    // the old primary's subscriber copy (rp-1) left the model.
    expect(m.subscribers).toHaveLength(1);
    const subscriberCopy = m.subscribers[0];
    expect(subscriberCopy.id).not.toBe('rp-src');
    expect(subscriberCopy.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);
    expect(subscriberCopy.patient).toEqual({ reference: 'Patient/p1' });
    expect(m.coverages[0].subscriber).toEqual({ reference: `urn:uuid:${subscriberCopy.id}` });
    expect(m.createdCopyIds?.size).toBe(2);
    expect(m.createdCopyIds?.has(m.coverages[0].id!)).toBe(true);
    expect(m.createdCopyIds?.has(subscriberCopy.id!)).toBe(true);

    // policyHolder.* rules resolve the urn-referenced copy and edit it, not the original.
    expect(readField(m, 'policyHolder.firstName', 'claim')).toBe('Sam');
    expect(writeField(m, 'policyHolder.firstName', 'Pat')).toBe(true);
    expect(subscriberCopy.name?.[0]?.given?.[0]).toBe('Pat');
    expect(rpOriginal.name?.[0]?.given?.[0]).toBe('Sam');
  });

  it('attaches coverage to a self-pay claim (no-coverage stub) and flips the billing type', () => {
    const m = makeModel();
    m.claim.insurance = [buildNoCoverageStub()];
    m.coverages = [];
    m.subscribers = [];
    m.patientCoverageContext = makeCoverageContext();
    expect(readField(m, 'billingType', 'claim')).toBe('Self Pay');

    expect(writeField(m, 'insurance.coverageFromPatient', 'workersComp')).toBe(true);

    expect(m.claim.insurance).toHaveLength(1);
    expect(m.claim.insurance?.[0]?.coverage?.reference).toBe(`urn:uuid:${m.coverages[0].id}`);
    expect(readField(m, 'billingType', 'claim')).toBe('Insurance Pay');
  });

  it('keeps the primary insurer when a secondary coverage is attached behind an existing primary', () => {
    const m = makeModel();
    m.patientCoverageContext = makeCoverageContext();
    m.claim.insurer = { reference: getPayerUrl('555666'), display: 'Primary Payer (555666)' };

    expect(writeField(m, 'secondaryInsurance.coverageFromPatient', 'workersComp')).toBe(true);

    const secondary = m.claim.insurance?.find((entry) => entry.sequence === 2);
    expect(secondary?.focal).toBe(false);
    expect(secondary?.coverage?.display).toBe('WorkSafe (999001)');
    expect(m.claim.insurance?.find((entry) => entry.focal)?.coverage?.reference).toBe('Coverage/cov-primary');
    expect(m.claim.insurer).toEqual({ reference: getPayerUrl('555666'), display: 'Primary Payer (555666)' });
  });

  it('points the insurer at a secondary coverage that becomes focal on a self-pay claim', () => {
    const m = makeModel();
    m.claim.insurance = [buildNoCoverageStub()];
    m.coverages = [];
    m.subscribers = [];
    m.patientCoverageContext = makeCoverageContext();

    expect(writeField(m, 'secondaryInsurance.coverageFromPatient', 'workersComp')).toBe(true);

    expect(m.claim.insurance).toHaveLength(1);
    expect(m.claim.insurance?.[0]?.focal).toBe(true);
    expect(m.claim.insurer).toEqual({ reference: getPayerUrl('999001'), display: 'WorkSafe (999001)' });
  });

  it('supersedes pending coverage and policy-holder copies when swapped twice in one run', () => {
    const m = makeModel();
    m.patientCoverageContext = makeCoverageContext();

    expect(writeField(m, 'insurance.coverageFromPatient', 'primary')).toBe(true);
    const firstCoverageCopyId = m.coverages[0].id!;
    const firstSubscriberCopyId = m.subscribers[0].id!;
    expect(writeField(m, 'insurance.coverageFromPatient', 'workersComp')).toBe(true);

    // Only the surviving copy is pending creation — superseded copies must never be POSTed.
    expect(m.createdCopyIds?.has(firstCoverageCopyId)).toBe(false);
    expect(m.createdCopyIds?.has(firstSubscriberCopyId)).toBe(false);
    expect(m.createdCopyIds?.size).toBe(1);
    expect(m.subscribers).toEqual([]);
    expect(m.claim.insurance?.[0]?.coverage?.reference).toBe(`urn:uuid:${m.coverages[0].id}`);
  });

  it('fails without touching the claim when the slot cannot be resolved', () => {
    const m = makeModel();
    const insuranceBefore = structuredClone(m.claim.insurance);

    // No prefetched context at all (no reference patient, or the loader found nothing).
    expect(writeField(m, 'insurance.coverageFromPatient', 'primary')).toBe(false);

    m.patientCoverageContext = makeCoverageContext();
    expect(writeField(m, 'insurance.coverageFromPatient', '')).toBe(false); // no "clear the coverage"
    expect(writeField(m, 'insurance.coverageFromPatient', 'tertiary')).toBe(false); // unknown slot
    expect(writeField(m, 'insurance.coverageFromPatient', 'secondary')).toBe(false); // slot not populated

    // A coverage held through a policy holder the context could not resolve must not be attached.
    m.patientCoverageContext.byType.primary!.subscriber = undefined;
    expect(writeField(m, 'insurance.coverageFromPatient', 'primary')).toBe(false);

    expect(m.claim.insurance).toEqual(insuranceBefore);
    expect(m.coverages[0].id).toBe('cov-primary');
    expect(m.subscribers).toHaveLength(1);
    expect(m.createdCopyIds).toBeUndefined();

    // A claim without a working-copy patient reference cannot take an attach.
    const noPatient = makeModel();
    noPatient.patientCoverageContext = makeCoverageContext();
    noPatient.claim.patient = {};
    expect(writeField(noPatient, 'insurance.coverageFromPatient', 'workersComp')).toBe(false);
  });
});

describe('rules-engine rule execution', () => {
  it('evaluateCondition handles all / field / and / or groups', () => {
    const m = makeModel();
    expect(evaluateCondition({ type: 'all' }, 'claim', m)).toBe(true);
    expect(evaluateCondition({ type: 'field', field: 'payerId', operator: 'eq', value: '123456' }, 'claim', m)).toBe(
      true
    );
    expect(
      evaluateCondition(
        {
          type: 'group',
          logic: 'and',
          conditions: [
            { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
            { type: 'field', field: 'serviceFacility.state', operator: 'eq', value: 'CA' },
          ],
        },
        'claim',
        m
      )
    ).toBe(true);
    expect(
      evaluateCondition(
        {
          type: 'group',
          logic: 'or',
          conditions: [
            { type: 'field', field: 'payerId', operator: 'eq', value: 'nope' },
            { type: 'field', field: 'serviceFacility.state', operator: 'eq', value: 'CA' },
          ],
        },
        'claim',
        m
      )
    ).toBe(true);
  });

  it('executes the canonical "remap payer id" rule', () => {
    const m = makeModel();
    const rule: BillingRule = {
      id: 'r-remap',
      name: 'Remap payer',
      description: 'If payer 123456 then set payer to 999999',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'payerId', value: '999999' }] },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.held).toBe(false);
    expect(readField(m, 'payerId', 'claim')).toBe('999999');
    // It re-points the claim's own working copies (Coverage.payor + Claim.insurer), not a display value.
    expect(m.coverages[0].payor?.[0]?.reference).toContain('999999');
    expect(m.claim.insurer?.reference).toContain('999999');
  });

  it('follows nested else-if branches', () => {
    const m = makeModel();
    const rule: BillingRule = {
      id: 'r-nested',
      name: 'Nested',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'payerId', operator: 'eq', value: 'AAA' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'patient.gender', value: 'male' }] },
          },
          {
            condition: { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
            outcome: {
              type: 'conditional',
              conditional: {
                branches: [
                  {
                    condition: { type: 'field', field: 'serviceFacility.state', operator: 'eq', value: 'CA' },
                    outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: 'NeedsReview' }] },
                  },
                ],
                otherwise: { type: 'noop' },
              },
            },
          },
        ],
      },
    };
    executeRule(rule, m);
    expect(readField(m, 'patient.gender', 'claim')).toBe('female'); // first branch not taken
    expect(claimTags(m)).toContain('NeedsReview');
  });

  it('halts on the Hold tag and skips disabled rules', () => {
    const m = makeModel();
    const holdRule: BillingRule = {
      id: 'r-hold',
      name: 'Always hold',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'applyTag', tag: HOLD_TAG_NAME },
                { type: 'setField', field: 'patient.lastName', value: 'ShouldNotApply' },
              ],
            },
          },
        ],
      },
    };
    const result = executeRule(holdRule, m);
    expect(result.held).toBe(true);
    expect(claimTags(m)).toContain(HOLD_TAG_NAME);
    // The action after the Hold tag must not run.
    expect(readField(m, 'patient.lastName', 'claim')).toBe('Doe');

    const disabled: BillingRule = { ...holdRule, id: 'r-off', enabled: false };
    const m2 = makeModel();
    expect(executeRule(disabled, m2).held).toBe(false);
    expect(claimTags(m2)).toEqual([]);
  });

  it('stops with an error when a setField action cannot be applied', () => {
    const m = makeModel();
    m.renderingProvider = undefined; // the action's target is missing from the claim
    const rule: BillingRule = {
      id: 'r-bad',
      name: 'Set rendering NPI',
      description: '',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: {
              type: 'actions',
              actions: [
                { type: 'setField', field: 'renderingProvider.npi', value: '5555555555' },
                { type: 'setField', field: 'patient.lastName', value: 'ShouldNotApply' },
              ],
            },
          },
        ],
      },
    };
    const result = executeRule(rule, m);
    expect(result.error).toContain('renderingProvider.npi');
    expect(result.held).toBe(false);
    // The run stops at the failed action; later actions must not apply.
    expect(readField(m, 'patient.lastName', 'claim')).toBe('Doe');
  });
});

describe('rules-engine serialization', () => {
  const rules: BillingRule[] = [
    {
      id: 'rule-a',
      name: 'Rule A',
      description: 'first',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'payerId', operator: 'eq', value: '123456' },
            outcome: { type: 'actions', actions: [{ type: 'setField', field: 'payerId', value: '999999' }] },
          },
        ],
      },
    },
    {
      id: 'rule-b',
      name: 'Rule B',
      description: '',
      enabled: false,
      conditional: {
        branches: [
          {
            condition: { type: 'all' },
            outcome: { type: 'actions', actions: [{ type: 'applyTag', tag: HOLD_TAG_NAME }] },
          },
        ],
      },
    },
    {
      id: 'rule-c',
      name: 'Rule C',
      description: 'service line actions',
      enabled: true,
      conditional: {
        branches: [
          {
            condition: { type: 'field', field: 'cptCodes', operator: 'contains', value: '99213' },
            outcome: {
              type: 'actions',
              actions: [
                {
                  type: 'updateServiceLines',
                  match: { type: 'field', property: 'cptCode', operator: 'eq', value: '99213' },
                  set: { property: 'modifiers', value: '25', operation: 'add' },
                },
                {
                  type: 'removeServiceLines',
                  match: { type: 'field', property: 'charges', operator: 'eq', value: '0' },
                },
                { type: 'addServiceLine', line: { cptCode: '99050', charges: '25' } },
              ],
            },
          },
        ],
      },
    },
  ];

  it('round-trips rules through a contained-Basic List preserving order', () => {
    const list = rulesToList('claim-submission', rules);
    expect(list.resourceType).toBe('List');
    expect(list.contained).toHaveLength(3);
    expect(list.entry?.map((e) => e.item?.reference)).toEqual(['#rule-a', '#rule-b', '#rule-c']);
    expect(listToRules(list)).toEqual(rules);
  });

  it("tags each engine's List with that engine's own code", () => {
    for (const engine of RULES_ENGINE_TYPES) {
      const list = rulesToList(engine, rules);
      expect(list.meta?.tag).toEqual([{ system: RULES_ENGINE_TAG_SYSTEM, code: RULES_ENGINE_FHIR[engine].listCode }]);
      expect(list.title).toBe(RULES_ENGINE_FHIR[engine].listTitle);
    }
    // The list codes must be distinct — each engine has its own rule set.
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].listCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('reflects reordering via entry order', () => {
    const reordered = [rules[1], rules[0]];
    const list = rulesToList('claim-submission', reordered);
    expect(listToRules(list).map((r) => r.id)).toEqual(['rule-b', 'rule-a']);
  });

  it('surfaces an unparseable rule as a disabled placeholder instead of failing the whole list', () => {
    const list = rulesToList('claim-submission', rules);
    const badRule = list.contained?.[0] as Basic;
    const definition = badRule.extension?.find((e) => e.url === RULE_DEFINITION_EXTENSION_URL);
    definition!.valueString = '{not valid json';

    const parsed = listToRules(list);
    expect(parsed).toHaveLength(3);
    // The broken rule survives (so a full-list save doesn't delete it) but is disabled and inert.
    expect(parsed[0]).toMatchObject({ id: 'rule-a', name: 'Rule A', enabled: false, conditional: { branches: [] } });
    expect(parsed[1]).toEqual(rules[1]);
    expect(parsed[2]).toEqual(rules[2]);
  });
});

describe('rules-engine kickoff task', () => {
  it("builds a requested Task focused on the claim, carrying the engine's own code", () => {
    const requester: Reference = {
      reference: 'Practitioner/practitioner',
    };
    for (const engine of RULES_ENGINE_TYPES) {
      const task = buildRulesEngineKickoffTask(engine, 'claim-123', false, requester);
      expect(task.status).toBe('requested');
      expect(task.focus?.reference).toBe('Claim/claim-123');
      expect(task.code?.coding?.[0]).toEqual({
        system: RULES_ENGINE_TASK_SYSTEM,
        code: RULES_ENGINE_FHIR[engine].taskCode,
      });
      expect(task.requester).toBe(requester);
    }
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].taskCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("builds a requested Task focused on the claim, carrying the engine's own code, skipping rules", () => {
    const requester: Reference = {
      reference: 'Practitioner/practitioner',
    };
    for (const engine of RULES_ENGINE_TYPES) {
      const task = buildRulesEngineKickoffTask(engine, 'claim-123', true, requester);
      expect(task.status).toBe('requested');
      expect(task.focus?.reference).toBe('Claim/claim-123');
      expect(task.code?.coding?.[0]).toEqual({
        system: RULES_ENGINE_TASK_SYSTEM,
        code: RULES_ENGINE_FHIR[engine].taskCode,
      });
      expect(task.input?.[0].type.coding?.[0]).toEqual({
        system: RULES_ENGINE_INPUT_SYSTEM,
        code: RULES_ENGINE_INPUT_SKIP_RULES_CODE,
      });
      expect(task.requester).toBe(requester);
    }
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].taskCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('builds a rules engine task for a new submission', () => {
    const requester: Reference = {
      reference: 'Practitioner/practitioner',
    };
    for (const engine of RULES_ENGINE_TYPES) {
      const task = buildRulesEngineKickoffTask(engine, 'claim-123', true, requester, 'new', 'primary');
      expect(task.status).toBe('requested');
      expect(task.focus?.reference).toBe('Claim/claim-123');
      expect(task.code?.coding?.[0]).toEqual({
        system: RULES_ENGINE_TASK_SYSTEM,
        code: RULES_ENGINE_FHIR[engine].taskCode,
      });
      expect(task.input?.length).toEqual(3);
      expect(task.input?.[0]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SKIP_RULES_CODE,
            },
          ],
        },
        valueBoolean: true,
      });
      expect(task.input?.[1]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
            },
          ],
        },
        valueString: 'new',
      });
      expect(task.input?.[2]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
            },
          ],
        },
        valueString: 'primary',
      });
      expect(task.requester).toBe(requester);
    }
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].taskCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('builds a rules engine task for a correction', () => {
    const requester: Reference = {
      reference: 'Practitioner/practitioner',
    };
    for (const engine of RULES_ENGINE_TYPES) {
      const task = buildRulesEngineKickoffTask(
        engine,
        'claim-123',
        true,
        requester,
        'correction',
        'primary',
        'PCCN-12345'
      );
      expect(task.status).toBe('requested');
      expect(task.focus?.reference).toBe('Claim/claim-123');
      expect(task.code?.coding?.[0]).toEqual({
        system: RULES_ENGINE_TASK_SYSTEM,
        code: RULES_ENGINE_FHIR[engine].taskCode,
      });
      expect(task.input?.length).toEqual(4);
      expect(task.input?.[0]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SKIP_RULES_CODE,
            },
          ],
        },
        valueBoolean: true,
      });
      expect(task.input?.[1]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
            },
          ],
        },
        valueString: 'correction',
      });
      expect(task.input?.[2]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
            },
          ],
        },
        valueString: 'primary',
      });
      expect(task.input?.[3]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_PAYER_CLAIM_CONTROL_NUMBER_CODE,
            },
          ],
        },
        valueString: 'PCCN-12345',
      });
      expect(task.requester).toBe(requester);
    }
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].taskCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('builds a rules engine task for a void', () => {
    const requester: Reference = {
      reference: 'Practitioner/practitioner',
    };
    for (const engine of RULES_ENGINE_TYPES) {
      const task = buildRulesEngineKickoffTask(engine, 'claim-123', true, requester, 'void', 'primary', 'PCCN-12345');
      expect(task.status).toBe('requested');
      expect(task.focus?.reference).toBe('Claim/claim-123');
      expect(task.code?.coding?.[0]).toEqual({
        system: RULES_ENGINE_TASK_SYSTEM,
        code: RULES_ENGINE_FHIR[engine].taskCode,
      });
      expect(task.input?.length).toEqual(4);
      expect(task.input?.[0]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SKIP_RULES_CODE,
            },
          ],
        },
        valueBoolean: true,
      });
      expect(task.input?.[1]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
            },
          ],
        },
        valueString: 'void',
      });
      expect(task.input?.[2]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
            },
          ],
        },
        valueString: 'primary',
      });
      expect(task.input?.[3]).toEqual({
        type: {
          coding: [
            {
              system: RULES_ENGINE_INPUT_SYSTEM,
              code: RULES_ENGINE_INPUT_PAYER_CLAIM_CONTROL_NUMBER_CODE,
            },
          ],
        },
        valueString: 'PCCN-12345',
      });
      expect(task.requester).toBe(requester);
    }
    const codes = RULES_ENGINE_TYPES.map((engine) => RULES_ENGINE_FHIR[engine].taskCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('maps task codes back to their engines', () => {
    for (const engine of RULES_ENGINE_TYPES) {
      expect(rulesEngineForTaskCode(RULES_ENGINE_FHIR[engine].taskCode)).toBe(engine);
    }
    expect(rulesEngineForTaskCode('run-unknown-rules')).toBeUndefined();
    expect(rulesEngineForTaskCode(undefined)).toBeUndefined();
  });
});

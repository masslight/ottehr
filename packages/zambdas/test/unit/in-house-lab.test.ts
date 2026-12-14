import { ActivityDefinition, Observation, ObservationDefinition } from 'fhir/r4b';
import { convertActivityDefinitionToDataEntryTestItem, quantityRangeFormat } from 'utils/lib/helpers/in-house-labs';
import { NonNormalResult } from 'utils/lib/types/api/lab';
import {
  ABNORMAL_OBSERVATION_INTERPRETATION,
  DEFAULT_OBSERVATION_DEFINITION_CODING,
  IN_HOUSE_OBS_DEF_ID_SYSTEM,
} from 'utils/lib/types/data/in-house/in-house.constants';
import {
  AdminInHouseLabItemDefinitionSchema,
  LOINC_CODE_ERROR_MESSAGE,
} from 'utils/lib/types/data/in-house/in-house.schema';
import { AdminInHouseLabItemDefinition } from 'utils/lib/types/data/in-house/in-house.types';
import { validateRequestParameters as validateAddParameters } from '../../src/ehr/lab/in-house/admin-add-in-house-lab/validateRequestParameters';
import { validateRequestParameters as validateUpdateParameters } from '../../src/ehr/lab/in-house/admin-update-in-house-lab/validateRequestParameters';
import { formatObsValueAndInterpretation } from '../../src/ehr/lab/in-house/handle-in-house-lab-results';
import {
  convertAdminInHouseLabItemDefinitionToActivityDefinition,
  getInHouseLabTestUrlAndVersion,
  makeInHouseObservationCode,
  parseActivityDefinitionToAdminInHouseLabItemDef,
  sanitizeForId,
} from '../../src/ehr/lab/shared/in-house-labs';
import { testItems as seedTestItems } from '../../src/scripts/data/base-in-house-lab-seed-data';
import { buildInHouseLabActivityDefinitions } from '../../src/scripts/labs/load-in-house-labs-tests';
import { ZambdaInput } from '../../src/shared/types/common';
import activityDefinitions from '../data/in-house-lab-activity-definitions.json';
import { adminTestItemConfigs } from '../data/in-house-lab-admin-test-config';

type ActivityDefToAdminItemConfig = {
  [K in keyof typeof adminTestItemConfigs]: {
    activityDef: ActivityDefinition;
    adminTestItem: AdminInHouseLabItemDefinition;
  };
};

const ACTIVITY_DEF_TO_ADMIN_ITEM_CONFIG: ActivityDefToAdminItemConfig = {
  // tests free text component and free text validation
  snellen: {
    activityDef: activityDefinitions.snellen.resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs.snellen,
  },
  // tests a whole bunch of component types and size
  urinalysis: {
    activityDef: activityDefinitions.urinalysis.resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs.urinalysis,
  },
  // tests a radio display component
  'covid19-antigen': {
    activityDef: activityDefinitions['covid19-antigen'].resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs['covid19-antigen'],
  },
  // the two alcohol tests handle reflex logic both from a parent and child test perspective
  'alcohol-test': {
    activityDef: activityDefinitions['alcohol-test'].resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs['alcohol-test'],
  },
  'alcohol-confirmation': {
    activityDef: activityDefinitions['alcohol-confirmation'].resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs['alcohol-confirmation'],
  },
  // tests commas in the item's name, and also all result values being non-abnormal
  'hcg-comma': {
    activityDef: activityDefinitions['hcg-comma'].resource as ActivityDefinition,
    adminTestItem: adminTestItemConfigs['hcg-comma'],
  },
};

describe('In-house admin tests', () => {
  describe('Admin test item configs convert to ActivityDefinitions properly', () => {
    Object.keys(ACTIVITY_DEF_TO_ADMIN_ITEM_CONFIG).forEach((key) => {
      const { activityDef, adminTestItem } = ACTIVITY_DEF_TO_ADMIN_ITEM_CONFIG[key];

      it(`${key} admin -> activityDef`, () => {
        const result = convertAdminInHouseLabItemDefinitionToActivityDefinition(adminTestItem);
        console.log('>>>this is the admin result', result);
        expect(result).toEqual(activityDef);
        expect(result.url).not.toContain(',');
      });
    });
  });

  describe('ActivityDefinitions convert to admin test item configs properly', () => {
    Object.keys(ACTIVITY_DEF_TO_ADMIN_ITEM_CONFIG).forEach((key) => {
      const { activityDef, adminTestItem } = ACTIVITY_DEF_TO_ADMIN_ITEM_CONFIG[key];

      it(`${key} activityDef -> admin`, () => {
        const result = parseActivityDefinitionToAdminInHouseLabItemDef(activityDef);

        expect(result).toEqual(adminTestItem);
      });
    });
  });

  it('writes no empty quantitativeDetails for a Quantity component without unit and precision', () => {
    const alcoholTest = adminTestItemConfigs['alcohol-test'];
    const adminTestItem: AdminInHouseLabItemDefinition = {
      ...alcoholTest,
      components: alcoholTest.components.map((component) =>
        component.dataType === 'Quantity'
          ? {
              ...component,
              normalRange: { low: component.normalRange.low, high: component.normalRange.high, unit: '' },
            }
          : component
      ),
    };

    const activityDef: ActivityDefinition = JSON.parse(
      JSON.stringify(convertAdminInHouseLabItemDefinitionToActivityDefinition(adminTestItem))
    );
    const obsDefs = activityDef.contained?.filter((resource) => resource.resourceType === 'ObservationDefinition');

    expect(obsDefs).not.toHaveLength(0);
    obsDefs?.forEach((obsDef) => expect(obsDef).not.toHaveProperty('quantitativeDetails'));
    expect(parseActivityDefinitionToAdminInHouseLabItemDef(activityDef)).toEqual(adminTestItem);
  });
});

describe('sanitizeForId', () => {
  it('passes through a clean alphanumeric string unchanged', () => {
    expect(sanitizeForId('CBC')).toBe('CBC');
  });

  it('converts commas to hyphens', () => {
    expect(sanitizeForId('a,b')).toBe('a-b');
  });

  it('preserves existing hyphens', () => {
    expect(sanitizeForId('a-b')).toBe('a-b');
  });

  it('strips spaces', () => {
    expect(sanitizeForId('Complete Blood Count')).toBe('CompleteBloodCount');
  });

  it('strips parentheses', () => {
    expect(sanitizeForId('CO2 (Total)')).toBe('CO2Total');
  });

  it('converts dots to hyphens', () => {
    expect(sanitizeForId('v1.2.3')).toBe('v1-2-3');
  });

  it('strips percent signs', () => {
    expect(sanitizeForId('50%')).toBe('50');
  });

  it('strips ampersands', () => {
    expect(sanitizeForId('A&B')).toBe('AB');
  });

  it('strips forward slashes', () => {
    expect(sanitizeForId('mL/dL')).toBe('mLdL');
  });

  it('handles a realistic lab test name with commas, spaces, and parens', () => {
    expect(sanitizeForId('Hepatitis B (surface Ag), IgM')).toBe('HepatitisBsurfaceAg-IgM');
  });

  it('returns an empty string when the entire input is non-alphanumeric non-structure characters', () => {
    expect(sanitizeForId('%%%')).toBe('');
  });

  it('converts dots to hyphens rather than stripping them', () => {
    expect(sanitizeForId('...')).toBe('---');
  });
});

describe('getInHouseLabTestUrlAndVersion — URL segment generation', () => {
  const makeItem = (name: string): AdminInHouseLabItemDefinition =>
    ({ name }) as unknown as AdminInHouseLabItemDefinition;

  it('removes spaces from the URL segment', () => {
    const { url } = getInHouseLabTestUrlAndVersion(makeItem('Complete Blood Count'), {});
    expect(url).toContain('/CompleteBloodCount');
  });

  it('converts commas to hyphens in the URL segment', () => {
    const { url } = getInHouseLabTestUrlAndVersion(makeItem('HCG, Urine'), {});
    expect(url).toContain('/HCG-Urine');
  });

  it('preserves parentheses in the URL segment for backward compatibility', () => {
    const { url } = getInHouseLabTestUrlAndVersion(makeItem('Urinalysis (UA)'), {});
    expect(url).toContain('/Urinalysis(UA)');
  });

  it('preserves dots in the URL segment', () => {
    const { url } = getInHouseLabTestUrlAndVersion(makeItem('Test v1.2'), {});
    expect(url).toContain('/Testv1.2');
  });
});

describe('In-house LOINC codes', () => {
  const urinalysis = adminTestItemConfigs.urinalysis;
  const withCodes = (testCodes: string[] | undefined, resultCodes: string[] | undefined): unknown => ({
    ...urinalysis,
    loincCode: testCodes,
    components: urinalysis.components.map((component, index) =>
      index === 0 ? { ...component, loincCode: resultCodes } : component
    ),
  });

  it('trims codes and drops blank ones', () => {
    const parsed = AdminInHouseLabItemDefinitionSchema.parse(withCodes([' 24356-8 '], ['  ']));
    expect(parsed.loincCode).toEqual(['24356-8']);
    expect(parsed.components[0].loincCode).toBeUndefined();
  });

  it('keeps every comma-separated code', () => {
    const parsed = AdminInHouseLabItemDefinitionSchema.parse(withCodes(undefined, ['2350-7, 58941-6']));
    expect(parsed.components[0].loincCode).toEqual(['2350-7', '58941-6']);
  });

  it('rejects a malformed code on the field it was entered in', () => {
    const result = AdminInHouseLabItemDefinitionSchema.safeParse(withCodes(['abc'], ['2350-77']));
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.error.issues;
    expect(issues.map((issue) => issue.path.join('.')).sort()).toEqual(['components.0.loincCode', 'loincCode']);
    issues.forEach((issue) => expect(issue.message).toBe(LOINC_CODE_ERROR_MESSAGE));
  });

  it('gives a component without a code the default coding', () => {
    const parsed = AdminInHouseLabItemDefinitionSchema.parse(withCodes(undefined, []));
    const activityDef = convertAdminInHouseLabItemDefinitionToActivityDefinition(
      parsed as AdminInHouseLabItemDefinition
    );
    const obsDef = activityDef.contained?.find(
      (resource): resource is ObservationDefinition => resource.resourceType === 'ObservationDefinition'
    );
    expect(obsDef?.code.coding).toEqual([DEFAULT_OBSERVATION_DEFINITION_CODING]);
  });

  it('hands the admin zambdas the normalized test, not the request as it came', () => {
    const newData = withCodes([' 24356-8 ', ''], [' 2350-7, 58941-6 ']);
    const input = (data: unknown): ZambdaInput =>
      ({
        body: JSON.stringify({ userId: 'user-id', data }),
        headers: { Authorization: 'Bearer token' },
        secrets: null,
      }) as ZambdaInput;

    const added = validateAddParameters(input(newData)).data;
    const edited = validateUpdateParameters(
      input({
        updateType: 'edit',
        data: { activityDefinitionIdToRetire: 'ad-id', canonicalUrl: 'url', versionToRetire: '1', newData },
      })
    ).data;

    [added, edited.updateType === 'edit' ? edited.data.newData : undefined].forEach((test) => {
      expect(test?.loincCode).toEqual(['24356-8']);
      expect(test?.components[0].loincCode).toEqual(['2350-7', '58941-6']);
    });
  });

  it("puts the result's own LOINC on the Observation code, not the test's", () => {
    const activityDef = activityDefinitions.urinalysis.resource as ActivityDefinition;
    const obsDefs = (activityDef.contained ?? []).filter(
      (resource): resource is ObservationDefinition => resource.resourceType === 'ObservationDefinition'
    );
    const glucose = obsDefs.find((obsDef) => obsDef.code.text === 'Glucose')!;

    const code = makeInHouseObservationCode(activityDef.code!, glucose);

    const nonLoinc = activityDef.code!.coding!.filter((coding) => coding.system !== 'http://loinc.org');
    expect(nonLoinc.length).toBeGreaterThan(0);
    expect(code.coding).toEqual([...nonLoinc, { system: 'http://loinc.org', code: '2350-7' }]);
  });

  it('carries no LOINC on the Observation when the result has none', () => {
    const code = makeInHouseObservationCode(
      {
        coding: [
          { system: 'http://loinc.org', code: '24356-8' },
          { system: 'cpt', code: '81002' },
        ],
      },
      { resourceType: 'ObservationDefinition', code: { coding: [DEFAULT_OBSERVATION_DEFINITION_CODING] } }
    );
    expect(code.coding).toEqual([{ system: 'cpt', code: '81002' }]);
  });
});

describe('In-house numeric results with no reference range', () => {
  const TCB: AdminInHouseLabItemDefinition = {
    name: 'Transcutaneous bilirubin (TcB)',
    device: 'Skin meter (transcutaneous bilirubinometer)',
    cptCode: [{ code: '88720', display: 'Bilirubin, total, transcutaneous' }],
    loincCode: ['58941-6'],
    repeatTest: false,
    components: [
      {
        componentName: 'TcB',
        loincCode: ['58941-6'],
        dataType: 'Quantity',
        normalRange: { unit: 'mg/dL', precision: 1 },
        display: { type: 'Numeric', nullOption: false },
      },
    ],
  };
  const withRange = (low: unknown, high: unknown): unknown => ({
    ...TCB,
    components: [{ ...TCB.components[0], normalRange: { low, high, unit: 'mg/dL', precision: 1 } }],
  });
  const obsDefOf = (ad: ActivityDefinition): ObservationDefinition =>
    ad.contained!.find((r): r is ObservationDefinition => r.resourceType === 'ObservationDefinition')!;
  const seededTcb = (): ActivityDefinition =>
    buildInHouseLabActivityDefinitions(seedTestItems).find((ad) => ad.name === 'Transcutaneous bilirubin (TcB)')!;

  it('saves a numeric result with both bounds blank, as cleared fields send them', () => {
    [withRange(undefined, undefined), withRange(null, null), withRange('', '')].forEach((test) => {
      const parsed = AdminInHouseLabItemDefinitionSchema.parse(test);
      const component = parsed.components[0];
      expect(component.dataType === 'Quantity' && component.normalRange).toEqual({ unit: 'mg/dL', precision: 1 });
    });
  });

  it('needs the other bound when only one is filled in', () => {
    const issuesOf = (test: unknown): string[] => {
      const result = AdminInHouseLabItemDefinitionSchema.safeParse(test);
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };
    expect(issuesOf(withRange(1, null))).toEqual(['components.0.normalRange.high']);
    expect(issuesOf(withRange(undefined, 5))).toEqual(['components.0.normalRange.low']);
    expect(issuesOf(withRange(5, 1))).toEqual(['components.0.normalRange.low', 'components.0.normalRange.high']);
  });

  it('writes no reference range and reads the test back as it was set up', () => {
    const ad = convertAdminInHouseLabItemDefinitionToActivityDefinition(TCB);
    const obsDef = obsDefOf(ad);
    expect(obsDef.qualifiedInterval).toBeUndefined();
    expect(obsDef.quantitativeDetails?.decimalPrecision).toBe(1);
    expect(parseActivityDefinitionToAdminInHouseLabItemDef(ad)).toEqual({ ...TCB, methods: {} });
  });

  it('seeds TcB with its device, CPT, LOINC codes and no reference range', () => {
    const ad = seededTcb();
    expect(ad.code?.coding).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: '88720' }),
        { system: 'http://loinc.org', code: '58941-6' },
      ])
    );
    expect(obsDefOf(ad).code.coding).toEqual([{ system: 'http://loinc.org', code: '58941-6' }]);
    const parsed = parseActivityDefinitionToAdminInHouseLabItemDef(ad);
    expect(parsed).toMatchObject({ ...TCB, methods: { analyzer: { device: TCB.device } } });
    expect(AdminInHouseLabItemDefinitionSchema.safeParse(parsed).success).toBe(true);
  });

  it('records a result with no range unflagged, and still flags one outside a range', () => {
    const ad = seededTcb();
    const noRange = formatObsValueAndInterpretation('12.5', obsDefOf(ad), ad.contained!);
    expect(noRange).toEqual({
      obsValue: { valueQuantity: { value: 12.5 } },
      obsInterpretation: {},
      nonNormalResult: NonNormalResult.Neutral,
    });

    const ranged = convertAdminInHouseLabItemDefinitionToActivityDefinition(
      withRange(0, 10) as AdminInHouseLabItemDefinition
    );
    expect(formatObsValueAndInterpretation('12.5', obsDefOf(ranged), ranged.contained!)).toMatchObject({
      obsInterpretation: { interpretation: [ABNORMAL_OBSERVATION_INTERPRETATION] },
      nonNormalResult: NonNormalResult.Abnormal,
    });
  });

  it('shows an unflagged result with a blank reference range', () => {
    const ad = seededTcb();
    const obsDef = obsDefOf(ad);
    const observation: Observation = {
      resourceType: 'Observation',
      status: 'final',
      code: { coding: [] },
      valueQuantity: { value: 12.5 },
      extension: [{ url: IN_HOUSE_OBS_DEF_ID_SYSTEM, valueString: obsDef.id }],
    };
    const component = convertActivityDefinitionToDataEntryTestItem(ad, [observation]).components.components![0];
    expect(component.result).toEqual({ entry: '12.5' });
    expect(component.dataType === 'Quantity' && quantityRangeFormat(component)).toBe('');
  });

  it("reads the test's device apart from its methods", () => {
    const testItem = convertActivityDefinitionToDataEntryTestItem(seededTcb());
    expect(testItem.methods).toEqual({ analyzer: { device: 'Skin meter (transcutaneous bilirubinometer)' } });
    expect(testItem.method).toBe('analyzer');
    expect(testItem.device).toBe('Skin meter (transcutaneous bilirubinometer)');
  });

  it('reads the device of a test created with a device and no method', () => {
    const ad = convertAdminInHouseLabItemDefinitionToActivityDefinition({
      ...adminTestItemConfigs.snellen,
      methods: undefined,
      device: 'Eye chart',
    });
    const testItem = convertActivityDefinitionToDataEntryTestItem(ad);
    expect(testItem.method).toBe('');
    expect(testItem.device).toBe('Eye chart');
  });
});

import { Questionnaire, QuestionnaireResponseItem } from 'fhir/r4b';
import { describe, expect, it } from 'vitest';
import {
  FORM_PLACEMENT_TAG_SYSTEM,
  OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS,
  PRACTICE_MANAGED_QUESTIONNAIRE_TAG,
  QR_DISTRIBUTION_TAG,
} from '../../fhir/constants';
import { PracticeManagedQuestionnaireSchema } from '../../types/data/practice-managed-questionnaires/practice-managed-questionnaire.schema';
import {
  PracticeManagedQuestionnaire,
  PracticeManagedQuestionnaireItem,
} from '../../types/data/practice-managed-questionnaires/practice-managed-questionnaire.types';
import { CalculableItem } from '../paperwork/calculated-answers';
import {
  fhirQuestionnaireItemToManaged,
  fhirQuestionnaireToPracticeManaged,
  formatQuestionnaireItemValueToString,
  formResponseLines,
  generatePracticeManagedQuestionnaireItemKey,
  getFormPlacement,
  hasAnyAnswer,
  isPracticeManagedQ,
  makePracticeManagedUrl,
  makeStandaloneFormDTO,
  PRACTICE_MANAGED_QUESTIONNAIRE_BASE_VERSION,
  practiceManagedQuestionnaireToFhir,
  qrSentManually,
  withFormPlacement,
} from './index';

const DATA_TYPE_URL = OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.dataType;
const INPUT_WIDTH_URL = OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.inputWidth;
const HIDE_CONTROL_LABEL_URL = OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.hideControlLabel;

const baseManagedQuestionnaire = (
  overrides: Partial<PracticeManagedQuestionnaire> = {}
): PracticeManagedQuestionnaire =>
  ({
    resourceType: 'Questionnaire',
    status: 'active',
    name: 'test-form',
    title: 'Test Form',
    url: 'https://ottehr.com/FHIR/Questionnaire/test-form',
    version: '1.0.0',
    item: [],
    ...overrides,
  }) as PracticeManagedQuestionnaire;

const managedItem = (overrides: Partial<PracticeManagedQuestionnaireItem> = {}): PracticeManagedQuestionnaireItem =>
  ({
    linkId: 'item-1',
    type: 'string',
    _key: 'abcd1234',
    ...overrides,
  }) as PracticeManagedQuestionnaireItem;

const baseFhirQuestionnaire = (overrides: Partial<Questionnaire> = {}): Questionnaire =>
  ({
    resourceType: 'Questionnaire',
    status: 'active',
    name: 'test-form',
    title: 'Test Form',
    item: [],
    ...overrides,
  }) as Questionnaire;

describe('practiceManagedQuestionnaireToFhir', () => {
  it('converts dataType and inputWidth fields to extensions and strips managed-only fields', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ dataType: 'Email', inputWidth: 's' })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).not.toHaveProperty('_key');
    expect(fhir.item?.[0]).not.toHaveProperty('dataType');
    expect(fhir.item?.[0]).not.toHaveProperty('inputWidth');
    expect(fhir.item?.[0].extension).toEqual(
      expect.arrayContaining([
        { url: DATA_TYPE_URL, valueString: 'Email' },
        { url: INPUT_WIDTH_URL, valueString: 's' },
      ])
    );
  });

  it('converts hideControlLabel on a boolean item to an extension and strips the field', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ type: 'boolean', hideControlLabel: true })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).not.toHaveProperty('hideControlLabel');
    expect(fhir.item?.[0].extension).toEqual([{ url: HIDE_CONTROL_LABEL_URL, valueBoolean: true }]);
  });

  it('drops a hideControlLabel left on an item that is no longer a boolean', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ type: 'string', hideControlLabel: true })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).not.toHaveProperty('hideControlLabel');
    expect(fhir.item?.[0].extension).toBeUndefined();
  });

  it('removes the hideControlLabel extension when the flag is turned off', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          type: 'boolean',
          hideControlLabel: undefined,
          extension: [{ url: HIDE_CONTROL_LABEL_URL, valueBoolean: true }],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].extension).toBeUndefined();
  });

  it('preserves non-ottehr extensions already present on the item', () => {
    const otherExt = { url: 'https://example.com/some-other-extension', valueString: 'keep-me' };
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ extension: [otherExt] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].extension).toEqual([otherExt]);
  });

  it('omits an empty string text field', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ text: '' })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).not.toHaveProperty('text');
  });

  it('filters out answerOption entries that are entirely empty strings', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          answerOption: [{ valueString: '' }, { valueString: 'keep' }],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([{ valueString: 'keep' }]);
  });

  it('removes the item with empty answerOption', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ answerOption: [{ valueString: '' }] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).toBeUndefined();
  });

  it('omits whitespace-only item text, including on nested items', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ type: 'group', text: '  ', item: [managedItem({ linkId: 'child-1', text: '\n' })] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0]).not.toHaveProperty('text');
    expect(fhir.item?.[0].item?.[0]).not.toHaveProperty('text');
  });

  it('keeps non-blank item text and answer options as typed', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ text: ' Age ', answerOption: [{ valueString: ' Yes ' }] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].text).toBe(' Age ');
    expect(fhir.item?.[0].answerOption).toEqual([{ valueString: ' Yes ' }]);
  });

  it('filters out whitespace-only string answer options', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ answerOption: [{ valueString: ' ' }, { valueString: 'keep' }] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([{ valueString: 'keep' }]);
  });

  it('drops a blank coded option label but keeps the coded answer', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          answerOption: [
            { valueCoding: { system: 'https://example.com/cs', code: '0', display: '' } },
            { valueCoding: { system: 'https://example.com/cs', code: '1', display: 'Yes' } },
          ],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([
      { valueCoding: { system: 'https://example.com/cs', code: '0' } },
      { valueCoding: { system: 'https://example.com/cs', code: '1', display: 'Yes' } },
    ]);
  });

  it('drops a coded option with neither a code nor a label', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          answerOption: [{ valueCoding: { system: 'https://example.com/cs', display: '  ' } }, { valueString: 'keep' }],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([{ valueString: 'keep' }]);
  });

  it('drops a blank code from a labelled coded option instead of sending an empty code', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          answerOption: [{ valueCoding: { system: 'https://example.com/cs', code: ' ', display: 'Yes' } }],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([
      { valueCoding: { system: 'https://example.com/cs', display: 'Yes' } },
    ]);
  });

  it('strips surrounding whitespace from a coded option code, which FHIR rejects as an invalid code', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ answerOption: [{ valueCoding: { system: 'https://example.com/cs', code: ' yes ' } }] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([{ valueCoding: { system: 'https://example.com/cs', code: 'yes' } }]);
  });

  it('keeps non-string answer options such as integers and dates', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [managedItem({ answerOption: [{ valueInteger: 0 }, { valueDate: '2030-01-01' }] })],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.item?.[0].answerOption).toEqual([{ valueInteger: 0 }, { valueDate: '2030-01-01' }]);
  });

  it('recursively converts nested items', () => {
    const questionnaire = baseManagedQuestionnaire({
      item: [
        managedItem({
          type: 'group',
          item: [managedItem({ linkId: 'child-1', dataType: 'SSN' })],
        }),
      ],
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    const child = fhir.item?.[0].item?.[0];
    expect(child).not.toHaveProperty('_key');
    expect(child?.extension).toEqual([{ url: DATA_TYPE_URL, valueString: 'SSN' }]);
  });

  it('adds the practice-managed tag when not already present', () => {
    const questionnaire = baseManagedQuestionnaire();

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.meta?.tag).toEqual(
      expect.arrayContaining([expect.objectContaining(PRACTICE_MANAGED_QUESTIONNAIRE_TAG)])
    );
  });

  it('does not duplicate the tag if it is already present', () => {
    const questionnaire = baseManagedQuestionnaire({
      meta: { tag: [PRACTICE_MANAGED_QUESTIONNAIRE_TAG] },
    });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.meta?.tag?.filter((t) => t.code === PRACTICE_MANAGED_QUESTIONNAIRE_TAG.code)).toHaveLength(1);
  });

  it('preserves other existing tags', () => {
    const otherTag = { system: 'https://example.com/other', code: 'other-tag' };
    const questionnaire = baseManagedQuestionnaire({ meta: { tag: [otherTag] } });

    const fhir = practiceManagedQuestionnaireToFhir(questionnaire);

    expect(fhir.meta?.tag).toEqual(
      expect.arrayContaining([otherTag, expect.objectContaining(PRACTICE_MANAGED_QUESTIONNAIRE_TAG)])
    );
  });
});

describe('fhirQuestionnaireToPracticeManaged', () => {
  it('assigns an 8-character _key to each item, including nested items', () => {
    const questionnaire = baseFhirQuestionnaire({
      item: [{ linkId: 'parent', type: 'group', item: [{ linkId: 'child', type: 'string' }] }],
    });

    const managed = fhirQuestionnaireToPracticeManaged(questionnaire);

    expect(managed.item?.[0]._key).toHaveLength(8);
  });

  it('defaults the version when none is provided', () => {
    const questionnaire = baseFhirQuestionnaire();

    const managed = fhirQuestionnaireToPracticeManaged(questionnaire);

    expect(managed.version).toBe(PRACTICE_MANAGED_QUESTIONNAIRE_BASE_VERSION);
  });

  it('preserves an explicit version', () => {
    const questionnaire = baseFhirQuestionnaire({ version: '2.3.1' });

    const managed = fhirQuestionnaireToPracticeManaged(questionnaire);

    expect(managed.version).toBe('2.3.1');
  });

  it('generates a url from the slugified title when none is provided', () => {
    const questionnaire = baseFhirQuestionnaire({ title: 'My Cool Form!' });

    const managed = fhirQuestionnaireToPracticeManaged(questionnaire);

    expect(managed.url).toBe(makePracticeManagedUrl('my-cool-form'));
  });

  it('preserves an explicit url', () => {
    const questionnaire = baseFhirQuestionnaire({ url: 'https://example.com/custom-url' });

    const managed = fhirQuestionnaireToPracticeManaged(questionnaire);

    expect(managed.url).toBe('https://example.com/custom-url');
  });

  it('throws when required fields like title are missing', () => {
    const questionnaire = baseFhirQuestionnaire({ title: undefined });

    expect(() => fhirQuestionnaireToPracticeManaged(questionnaire)).toThrow(/Questionnaire is missing required fields/);
  });

  it('throws when status is missing', () => {
    const questionnaire = baseFhirQuestionnaire({ status: undefined });

    expect(() => fhirQuestionnaireToPracticeManaged(questionnaire)).toThrow();
  });
});

describe('PracticeManagedQuestionnaireSchema', () => {
  const valid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    resourceType: 'Questionnaire',
    status: 'active',
    name: 'intake',
    title: 'Intake',
    url: 'https://ottehr.com/FHIR/Questionnaire/intake',
    version: '1.0.0',
    item: [],
    ...overrides,
  });

  it.each([
    ['title', '   '],
    ['title', ''],
    ['name', ''],
    ['name', ' '],
  ])('rejects a blank %s (%j)', (field, value) => {
    expect(PracticeManagedQuestionnaireSchema.safeParse(valid({ [field]: value })).success).toBe(false);
  });

  it('turns a blank description into no description', () => {
    const parsed = PracticeManagedQuestionnaireSchema.parse(valid({ description: '  ' }));

    expect(parsed.description).toBeUndefined();
  });

  it('keeps a non-blank description', () => {
    expect(PracticeManagedQuestionnaireSchema.parse(valid({ description: 'For new patients' })).description).toBe(
      'For new patients'
    );
  });
});

describe('generatePracticeManagedQuestionnaireItemKey', () => {
  it('returns an 8-character string', () => {
    expect(generatePracticeManagedQuestionnaireItemKey()).toHaveLength(8);
  });

  it('returns a different value on each call', () => {
    const first = generatePracticeManagedQuestionnaireItemKey();
    const second = generatePracticeManagedQuestionnaireItemKey();
    expect(first).not.toBe(second);
  });
});

describe('fhirQuestionnaireItemToManaged', () => {
  it('extracts a valid dataType extension into the dataType field', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'string',
      extension: [{ url: DATA_TYPE_URL, valueString: 'Email' }],
    });

    expect(item.dataType).toBe('Email');
    expect(item.extension).toBeUndefined();
  });

  it('leaves dataType undefined when the extension value is not a recognized data type', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'string',
      extension: [{ url: DATA_TYPE_URL, valueString: 'not-a-real-type' }],
    });

    expect(item.dataType).toBeUndefined();
  });

  it('extracts a valid inputWidth extension into the inputWidth field', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'string',
      extension: [{ url: INPUT_WIDTH_URL, valueString: 'm' }],
    });

    expect(item.inputWidth).toBe('m');
  });

  it('extracts a hideControlLabel extension into the hideControlLabel field', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'boolean',
      extension: [{ url: HIDE_CONTROL_LABEL_URL, valueBoolean: true }],
    });

    expect(item.hideControlLabel).toBe(true);
    expect(item.extension).toBeUndefined();
  });

  it('leaves hideControlLabel undefined when the extension is false', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'boolean',
      extension: [{ url: HIDE_CONTROL_LABEL_URL, valueBoolean: false }],
    });

    expect(item.hideControlLabel).toBeUndefined();
  });

  it('preserves non-ottehr extensions', () => {
    const otherExt = { url: 'https://example.com/other', valueString: 'value' };
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'item-1',
      type: 'string',
      extension: [otherExt],
    });

    expect(item.extension).toEqual([otherExt]);
  });

  it('assigns an 8-character _key', () => {
    const item = fhirQuestionnaireItemToManaged({ linkId: 'item-1', type: 'string' });

    expect(item._key).toHaveLength(8);
  });

  it('recursively converts nested items', () => {
    const item = fhirQuestionnaireItemToManaged({
      linkId: 'parent',
      type: 'group',
      item: [{ linkId: 'child', type: 'string' }],
    });

    expect(item.item?.[0]._key).toHaveLength(8);
    expect(item.item?.[0].linkId).toBe('child');
  });

  it('throws when required fields are missing', () => {
    expect(() => fhirQuestionnaireItemToManaged({} as any)).toThrow(/Questionnaire item is missing required fields/);
  });
});

describe('isPracticeManagedQ', () => {
  it('returns false for undefined', () => {
    expect(isPracticeManagedQ(undefined)).toBe(false);
  });

  it('returns false when the tag is absent', () => {
    expect(isPracticeManagedQ(baseFhirQuestionnaire())).toBe(false);
  });

  it('returns true when the practice-managed tag is present', () => {
    const questionnaire = baseFhirQuestionnaire({ meta: { tag: [PRACTICE_MANAGED_QUESTIONNAIRE_TAG] } });

    expect(isPracticeManagedQ(questionnaire)).toBe(true);
  });

  it('returns false for a tag with a matching code but different system', () => {
    const questionnaire = baseFhirQuestionnaire({
      meta: { tag: [{ system: 'https://example.com/other', code: PRACTICE_MANAGED_QUESTIONNAIRE_TAG.code }] },
    });

    expect(isPracticeManagedQ(questionnaire)).toBe(false);
  });
});

describe('qrSentManually', () => {
  it('returns false for undefined', () => {
    expect(qrSentManually(undefined)).toBe(false);
  });

  it('returns true when the qr-distribution tag is present', () => {
    expect(
      qrSentManually({
        resourceType: 'QuestionnaireResponse',
        status: 'completed',
        meta: { tag: [QR_DISTRIBUTION_TAG] },
      })
    ).toBe(true);
  });

  it('returns false when the tag is absent', () => {
    expect(qrSentManually({ resourceType: 'QuestionnaireResponse', status: 'completed' })).toBe(false);
  });
});

describe('formatQuestionnaireItemValueToString', () => {
  const format = (item: QuestionnaireResponseItem | undefined): string =>
    formatQuestionnaireItemValueToString(item, new Map());

  it('returns an empty string for an undefined item', () => {
    expect(format(undefined)).toBe('');
  });

  it('returns an empty string when there is no answer', () => {
    expect(format({ linkId: 'item-1' })).toBe('');
  });

  it('prefers valueCoding.display', () => {
    const item: QuestionnaireResponseItem = {
      linkId: 'item-1',
      answer: [{ valueCoding: { display: 'Yes' } }],
    };

    expect(format(item)).toBe('Yes');
  });

  it('formats valueString, including an empty string', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueString: 'hello' }] })).toBe('hello');
    expect(format({ linkId: 'item-1', answer: [{ valueString: '' }] })).toBe('');
  });

  it('formats valueBoolean as Positive/Negative', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueBoolean: true }] })).toBe('Positive');
    expect(format({ linkId: 'item-1', answer: [{ valueBoolean: false }] })).toBe('Negative');
  });

  it('formats valueInteger, including zero', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueInteger: 42 }] })).toBe('42');
    expect(format({ linkId: 'item-1', answer: [{ valueInteger: 0 }] })).toBe('0');
  });

  it('formats valueDecimal', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueDecimal: 1.5 }] })).toBe('1.5');
  });

  it('formats valueDate and valueDateTime', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueDate: '2024-01-01' }] })).toBe('2024-01-01');
    expect(
      format({
        linkId: 'item-1',
        answer: [{ valueDateTime: '2024-01-01T00:00:00Z' }],
      })
    ).toBe('2024-01-01T00:00:00Z');
  });

  it('returns an empty string for an unrecognized answer type', () => {
    expect(format({ linkId: 'item-1', answer: [{ valueReference: { reference: 'x' } }] })).toBe('');
  });

  it('formats every selection of a multi-select question', () => {
    expect(
      format({
        linkId: 'symptoms',
        answer: [{ valueCoding: { display: 'Headache' } }, { valueCoding: { display: 'Nausea' } }],
      })
    ).toBe('Headache, Nausea');
  });

  describe('calculated items', () => {
    const calculated: CalculableItem = {
      linkId: 'total',
      type: 'integer',
      calculatedExpression: { language: 'text/javascript', expression: 'answers["a"]||0' },
    };
    const questions = new Map<string, CalculableItem>([['total', calculated]]);

    it('formats a calculated number with formatCalculatedValue', () => {
      expect(formatQuestionnaireItemValueToString({ linkId: 'total', answer: [{ valueInteger: 7 }] }, questions)).toBe(
        '7'
      );
    });

    it('formats a calculated boolean as Yes/No rather than Positive/Negative', () => {
      const boolQuestions = new Map([['flag', { ...calculated, linkId: 'flag', type: 'boolean' }]]);
      expect(
        formatQuestionnaireItemValueToString({ linkId: 'flag', answer: [{ valueBoolean: true }] }, boolQuestions)
      ).toBe('Yes');
    });

    it('formats a non-calculated question as before', () => {
      const plain = new Map<string, CalculableItem>([['total', { linkId: 'total', type: 'boolean' }]]);
      expect(formatQuestionnaireItemValueToString({ linkId: 'total', answer: [{ valueBoolean: true }] }, plain)).toBe(
        'Positive'
      );
    });
  });
});

describe('makePracticeManagedUrl', () => {
  it('builds the expected url from a slug', () => {
    expect(makePracticeManagedUrl('my-form')).toBe('https://ottehr.com/FHIR/Questionnaire/my-form');
  });
});

describe('makeStandaloneFormDTO', () => {
  it('falls back to default title and empty id when missing', () => {
    const dto = makeStandaloneFormDTO(baseFhirQuestionnaire({ title: undefined, id: undefined, item: undefined }), {
      resourceType: 'QuestionnaireResponse',
      status: 'completed',
    });

    expect(dto.questionnaireTitle).toBe('A form');
    expect(dto.questionnaireId).toBe('');
    expect(dto.allItems).toEqual([]);
  });

  it('uses the provided title, id, and questionnaireResponse', () => {
    const questionnaireResponse = { resourceType: 'QuestionnaireResponse' as const, status: 'completed' as const };
    const dto = makeStandaloneFormDTO(
      baseFhirQuestionnaire({ title: 'Intake Form', id: 'q-123' }),
      questionnaireResponse
    );

    expect(dto.questionnaireTitle).toBe('Intake Form');
    expect(dto.questionnaireId).toBe('q-123');
    expect(dto.questionnaireResponse).toBe(questionnaireResponse);
  });

  it('does not mutate the original questionnaire item array', () => {
    const questionnaire = baseFhirQuestionnaire({
      item: [{ linkId: 'parent', type: 'group', item: [{ linkId: 'child', type: 'string' }] }],
    });
    const originalNestedItem = questionnaire.item?.[0];

    makeStandaloneFormDTO(questionnaire, { resourceType: 'QuestionnaireResponse', status: 'completed' });

    expect(questionnaire.item?.[0]).toBe(originalNestedItem);
    expect(questionnaire.item?.[0].item?.[0].linkId).toBe('child');
  });
});

describe('form placement', () => {
  const otherTag = { system: 'https://example.test/other', code: 'x' };

  it('defaults to Visit details when the form has no placement tag', () => {
    expect(getFormPlacement({ meta: { tag: [otherTag] } })).toBe('visit-details');
    expect(getFormPlacement(undefined)).toBe('visit-details');
  });

  it('reads the placement tag and ignores unknown codes', () => {
    expect(getFormPlacement({ meta: { tag: [{ system: FORM_PLACEMENT_TAG_SYSTEM, code: 'screening' }] } })).toBe(
      'screening'
    );
    expect(getFormPlacement({ meta: { tag: [{ system: FORM_PLACEMENT_TAG_SYSTEM, code: 'bogus' }] } })).toBe(
      'visit-details'
    );
  });

  it('replaces the placement tag, keeps other tags, and stores Visit details as no tag', () => {
    const screening = withFormPlacement([otherTag], 'screening');
    expect(screening).toEqual([otherTag, { system: FORM_PLACEMENT_TAG_SYSTEM, code: 'screening' }]);
    expect(withFormPlacement(screening, 'questionnaires')).toEqual([
      otherTag,
      { system: FORM_PLACEMENT_TAG_SYSTEM, code: 'questionnaires' },
    ]);
    expect(withFormPlacement(screening, 'visit-details')).toEqual([otherTag]);
  });
});

describe('formResponseLines', () => {
  it('lists every question in form order with its answer, blank when unanswered', () => {
    const questionnaire = baseFhirQuestionnaire({
      item: [
        {
          linkId: 'page',
          type: 'group',
          item: [
            { linkId: 'cig', type: 'choice', text: 'Cigarettes' },
            { linkId: 'note', type: 'display', text: 'A note' },
            { linkId: 'perday', type: 'string', text: 'How many per day' },
          ],
        },
      ],
    });
    const lines = formResponseLines(
      makeStandaloneFormDTO(questionnaire, {
        resourceType: 'QuestionnaireResponse',
        status: 'completed',
        item: [{ linkId: 'page', item: [{ linkId: 'cig', answer: [{ valueString: 'No' }] }] }],
      })
    );

    expect(lines).toEqual([
      { linkId: 'cig', question: 'Cigarettes', answer: 'No', answered: true },
      { linkId: 'perday', question: 'How many per day', answer: '', answered: false },
    ]);
  });

  it('includes questions outside a page and inside nested groups, as imported forms have them', () => {
    const questionnaire = baseFhirQuestionnaire({
      item: [
        { linkId: 'top', type: 'string', text: 'Top-level question' },
        {
          linkId: 'page',
          type: 'group',
          item: [
            {
              linkId: 'section',
              type: 'group',
              text: 'Section',
              item: [{ linkId: 'nested', type: 'string', text: 'Nested question' }],
            },
          ],
        },
      ],
    });
    const lines = formResponseLines(
      makeStandaloneFormDTO(questionnaire, {
        resourceType: 'QuestionnaireResponse',
        status: 'completed',
        item: [
          { linkId: 'top', answer: [{ valueString: 'A' }] },
          {
            linkId: 'page',
            item: [{ linkId: 'section', item: [{ linkId: 'nested', answer: [{ valueString: 'B' }] }] }],
          },
        ],
      })
    );

    expect(lines.map(({ linkId, answer }) => [linkId, answer])).toEqual([
      ['top', 'A'],
      ['nested', 'B'],
    ]);
  });
});

describe('hasAnyAnswer', () => {
  const questionnaire = baseFhirQuestionnaire({
    item: [{ linkId: 'page', type: 'group', item: [{ linkId: 'q', type: 'string', text: 'Question' }] }],
  });

  it('is false for a sent form nobody has answered yet', () => {
    const form = makeStandaloneFormDTO(questionnaire, {
      resourceType: 'QuestionnaireResponse',
      status: 'in-progress',
      item: [{ linkId: 'page', item: [] }],
    });
    expect(hasAnyAnswer(form)).toBe(false);
  });

  it('is true once any question is answered', () => {
    const form = makeStandaloneFormDTO(questionnaire, {
      resourceType: 'QuestionnaireResponse',
      status: 'in-progress',
      item: [{ linkId: 'page', item: [{ linkId: 'q', answer: [{ valueString: 'Yes' }] }] }],
    });
    expect(hasAnyAnswer(form)).toBe(true);
  });

  it('counts an answer that has no display text, so the form still reaches the note', () => {
    const form = makeStandaloneFormDTO(questionnaire, {
      resourceType: 'QuestionnaireResponse',
      status: 'completed',
      item: [{ linkId: 'page', item: [{ linkId: 'q', answer: [{ valueCoding: { code: 'y' } }] }] }],
    });
    expect(hasAnyAnswer(form)).toBe(true);
  });

  it("ignores answers to other forms' questions on a shared paperwork response", () => {
    const form = makeStandaloneFormDTO(questionnaire, {
      resourceType: 'QuestionnaireResponse',
      status: 'completed',
      item: [{ linkId: 'demographics', item: [{ linkId: 'first-name', answer: [{ valueString: 'Sam' }] }] }],
    });
    expect(hasAnyAnswer(form)).toBe(false);
  });
});

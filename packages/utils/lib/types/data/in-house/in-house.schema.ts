import { ProcedureModifier } from 'candidhealth/api/index.js';
import { z } from 'zod';
import { FHIR_CODE_REGEX } from '../../constants';
import { REFLEX_TEST_CONDITION_LANGUAGES } from './in-house.constants';

const nonEmptyString = (message?: string): z.ZodString => z.string().trim().nonempty(message);

export const LOINC_CODE_REGEX = /^\d{1,7}-\d$/;
export const LOINC_CODE_ERROR_MESSAGE = 'Enter a LOINC code: numbers, a hyphen, then one digit (for example 2350-7)';

// the admin form edits the codes as one comma-separated text value
const normalizeLoincCodes = (codes: string[] | undefined): string[] | undefined => {
  const normalized = codes
    ?.flatMap((code) => code.split(','))
    .map((code) => code.trim())
    .filter(Boolean);

  return normalized?.length ? [...new Set(normalized)] : undefined;
};

const LoincCodesSchema = z
  .array(z.string())
  .optional()
  .transform(normalizeLoincCodes)
  .refine((codes) => !codes || codes.every((code) => LOINC_CODE_REGEX.test(code)), LOINC_CODE_ERROR_MESSAGE);

// coerce since forms sometimes submit as strings; a cleared field comes as null or ''
const OptionalRangeBoundSchema = z.preprocess(
  (value) => (value === null || value === '' ? undefined : value),
  z.coerce.number().optional()
);

const ReflexLogicSchema = z.object({
  testToRun: z.object({
    testName: nonEmptyString('Test name is required'),
    testCanonicalUrl: nonEmptyString('Canonical URL is required'),
  }),
  triggerAlert: nonEmptyString('Trigger alert is required'),
  condition: z.object({
    description: z.string(),
    language: z.nativeEnum(REFLEX_TEST_CONDITION_LANGUAGES),
    expression: nonEmptyString('Expression is required'),
  }),
});

const BaseComponentSchema = z.object({
  componentName: nonEmptyString('Test component name required'),
  loincCode: LoincCodesSchema,
  reflexLogic: z
    .union([
      ReflexLogicSchema,
      z.object({
        parentTestUrl: nonEmptyString(),
      }),
    ])
    .optional(),
});

const CodeableConceptComponentSchema = BaseComponentSchema.extend({
  dataType: z.literal('CodeableConcept'),
  valueSet: z
    .array(
      z.object({
        isAbnormal: z.boolean(),
        code: nonEmptyString('Selectable component must have a value').regex(
          FHIR_CODE_REGEX,
          'Code must not have leading, trailing, or consecutive spaces'
        ),
        display: nonEmptyString('Selectable component must have a value'),
      })
    )
    .min(1, 'Must contain at least one selectable value'),
  display: z.object({
    type: z.enum(['Radio', 'Select']),
    nullOption: z.boolean(),
  }),
  unit: nonEmptyString('Unit must be at least length 1').optional(),
  quantitativeReference: z.record(z.string()).optional(),
});

const QuantityComponentSchema = BaseComponentSchema.extend({
  dataType: z.literal('Quantity'),
  normalRange: z
    .object({
      low: OptionalRangeBoundSchema,
      high: OptionalRangeBoundSchema,
      precision: z.coerce.number({ invalid_type_error: 'Please enter a valid number.' }).optional(),
      unit: z
        .string()
        .trim()
        .refine(
          (unit) => unit === '' || FHIR_CODE_REGEX.test(unit),
          'Unit must not have leading, trailing, or consecutive spaces'
        )
        .default(''),
    })
    .superRefine((val, ctx) => {
      if (val.low === undefined && val.high === undefined) return;
      if (val.low === undefined || val.high === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Enter both Low and High, or leave both blank for no reference range',
          path: [val.low === undefined ? 'low' : 'high'],
        });
        return;
      }
      if (val.low >= val.high) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Low must be less than high',
          path: ['low'], // attach error to specific field
        });

        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'High must be greater than low',
          path: ['high'],
        });
      }
    }),
  display: z.object({
    type: z.literal('Numeric'),
    nullOption: z.boolean(),
  }),
});

const StringComponentSchema = BaseComponentSchema.extend({
  dataType: z.literal('string'),
  display: z.object({
    type: z.literal('Free Text'),
    validations: z
      .object({
        format: z
          .object({
            value: z.union([z.string(), z.number()]),
            display: nonEmptyString('Validation display message must be at least 1 character if provided'),
          })
          .optional(),
      })
      .optional(),
  }),
});

const TestItemComponentSchema = z.discriminatedUnion('dataType', [
  CodeableConceptComponentSchema,
  QuantityComponentSchema,
  StringComponentSchema,
]);

const ProcedureModifierEnum = z.nativeEnum(ProcedureModifier);

const CptCodeInHouseLabDefinitionSchema = z.object({
  code: nonEmptyString('CPT Code required'),
  display: nonEmptyString('CPT display must be opulated when provided').optional(),
  modifier: z
    .array(
      z.object({
        code: ProcedureModifierEnum,
        display: nonEmptyString('Modifier display required'),
      })
    )
    .transform((modArray) => (modArray?.length ? modArray : undefined)) // make sure we don't get empty arrays
    .optional(),
});

export const AdminInHouseLabItemDefinitionSchema = z.object({
  name: nonEmptyString('Must include a non-empty name').regex(
    FHIR_CODE_REGEX, // name is mapped to code.coding.[x].code
    'Name must not have leading, trailing, or consecutive spaces'
  ),
  device: nonEmptyString('Device name must be non-empty if provided')
    .nullable()
    .transform((val) => val ?? undefined) // the FE will pass null if the field is cleared
    .optional(),
  methods: z
    .object({
      manual: z.object({ device: nonEmptyString('Device must be non-empty if provided') }).optional(),
      analyzer: z.object({ device: nonEmptyString('Device must be non-empty if provided') }).optional(),
      machine: z.object({ device: nonEmptyString('Device must be non-empty if provided') }).optional(),
    })
    .optional(),
  cptCode: z.array(CptCodeInHouseLabDefinitionSchema).min(1, 'Definition must contain at least one CPT Code'),
  loincCode: LoincCodesSchema,
  repeatTest: z.boolean(),
  components: z.array(TestItemComponentSchema).min(1, 'Test must contain at least one component'),
  note: nonEmptyString('Note must be non-empty if provided').optional(),
});

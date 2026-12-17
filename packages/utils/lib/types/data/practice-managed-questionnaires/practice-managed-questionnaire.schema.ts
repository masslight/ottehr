import { QuestionnaireBaseSchema } from 'config-types/config/questionnaire';
import z from 'zod';
import { optionalTextSchema, requiredTextSchema } from '../../text-schemas';
import {
  OTTEHR_DATA_TYPES,
  OTTEHR_INPUT_WIDTHS,
  QUESTIONNAIRE_ITEM_TYPES,
  TAGGED_FORM_PLACEMENTS,
} from './practice-managed-questionnaire.types';

export const DataTypeSchema = z.enum(OTTEHR_DATA_TYPES);
export const InputWidthSchema = z.enum(OTTEHR_INPUT_WIDTHS);

export const PracticeManagedQuestionnaireItemSchema = z
  .object({
    linkId: z.string(),
    type: z.enum(QUESTIONNAIRE_ITEM_TYPES),
    // these are custom fields that will be mapped to questionnaire extension when converted to fhir format
    dataType: DataTypeSchema.optional(),
    inputWidth: InputWidthSchema.optional(),
    // boolean items only: hides the heading above the checkbox, leaving just the text beside it
    hideControlLabel: z.boolean().optional(),
    // custom field needed for react stability
    _key: z.string().length(8),
  })
  .passthrough();

export const PracticeManagedQuestionnaireSchema = QuestionnaireBaseSchema.extend({
  name: requiredTextSchema,
  title: requiredTextSchema,
  description: optionalTextSchema,
  item: PracticeManagedQuestionnaireItemSchema.array(),
}).passthrough();

export const PracticeManagedQuestionnaireUpdateStatusSchema = z.object({
  questionnaireId: z.string().uuid(),
  newStatus: z.enum(['draft', 'active', 'retired', 'unknown']),
});

export const GetStandAlonePaperworkInputSchema = z.object({
  questionnaireResponseId: z.string().uuid(),
});

export const GetPatientFormResponsesInputSchema = z.object({
  patientId: z.string().uuid(),
  placements: z.array(z.enum(TAGGED_FORM_PLACEMENTS)).min(1),
});

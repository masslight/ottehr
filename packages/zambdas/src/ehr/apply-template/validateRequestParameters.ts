import {
  ApplyTemplateZambdaInput,
  TEMPLATE_SECTION_DEFAULT_ACTIONS,
  TEMPLATE_SECTIONS_NO_APPEND,
  TEMPLATE_SECTIONS_NO_OVERWRITE,
  TemplateSectionAction,
  TemplateSectionActions,
  TemplateSectionKey,
} from 'utils/lib/types/data/apply-template.types';
import { CreateLabPaymentMethodSchema } from 'utils/lib/types/data/labs/labs.types';
import { MISSING_REQUEST_BODY, MISSING_REQUEST_SECRETS, NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { z } from 'zod';
import { ZambdaInput } from '../../shared/types/common';
import { safeValidate } from '../../shared/validation';

const VALID_ACTIONS: readonly TemplateSectionAction[] = ['skip', 'overwrite', 'append'];

const VALID_SECTION_KEYS: ReadonlySet<TemplateSectionKey> = new Set(
  Object.keys(TEMPLATE_SECTION_DEFAULT_ACTIONS) as TemplateSectionKey[]
);

const sectionActionsSchema = z
  .record(z.string(), z.string())
  .optional()
  .superRefine((raw, ctx) => {
    if (raw === undefined) return;
    for (const [key, value] of Object.entries(raw)) {
      if (!VALID_SECTION_KEYS.has(key as TemplateSectionKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown template section: ${key}`,
        });
        return;
      }
      if (!VALID_ACTIONS.includes(value as TemplateSectionAction)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid action for section ${key}: ${value}. Must be one of: ${VALID_ACTIONS.join(', ')}`,
        });
        return;
      }
      if (value === 'append' && TEMPLATE_SECTIONS_NO_APPEND.has(key as TemplateSectionKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Section ${key} does not support the 'append' action`,
        });
        return;
      }
      if (value === 'overwrite' && TEMPLATE_SECTIONS_NO_OVERWRITE.has(key as TemplateSectionKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Section ${key} does not support the 'overwrite' action`,
        });
        return;
      }
    }
  });

const externalLabSchema = z
  .object(
    {
      paymentMethod: z.enum(CreateLabPaymentMethodSchema.options, {
        message: `Invalid externalLabs.paymentMethod. Must be one of: ${CreateLabPaymentMethodSchema.options.join(
          ', '
        )}`,
      }),
    },
    { invalid_type_error: 'externalLabs must be an object' }
  )
  .optional();

const ApplyTemplateSchema = z.object({
  templateName: z.string().trim().min(1),
  // Optional: the template List id. When present it uniquely identifies the template to apply
  // (titles are not unique), so the server targets this exact template rather than searching by
  // name. Older callers that only know the name omit it and fall back to the title lookup.
  templateId: z.string().uuid().optional(),
  encounterId: z.string().uuid(),
  sectionActions: sectionActionsSchema,
  externalLabs: externalLabSchema,
});

export function validateRequestParameters(
  input: ZambdaInput
): ApplyTemplateZambdaInput & Pick<ZambdaInput, 'secrets'> & { userToken: string } {
  if (!input.secrets) {
    throw MISSING_REQUEST_SECRETS;
  }

  if (!input.body) {
    throw MISSING_REQUEST_BODY;
  }

  const authHeader = input.headers?.Authorization;
  if (!authHeader) {
    throw NOT_AUTHORIZED;
  }
  const userToken = authHeader.replace('Bearer ', '');

  const parsed = JSON.parse(input.body) as unknown;
  const {
    templateName,
    templateId,
    encounterId,
    sectionActions,
    externalLabs: validatedExternalLabs,
  } = safeValidate(ApplyTemplateSchema, parsed);

  const validatedSectionActions: TemplateSectionActions = (sectionActions as TemplateSectionActions) ?? undefined;

  return {
    templateName,
    ...(templateId ? { templateId } : {}),
    encounterId,
    sectionActions: validatedSectionActions,
    ...(validatedExternalLabs ? { externalLabs: validatedExternalLabs } : {}),
    secrets: input.secrets,
    userToken,
  };
}

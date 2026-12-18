import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { List } from 'fhir/r4b';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { AdminRenameTemplateInput } from 'utils/lib/types/data/admin-template.types';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { topLevelCatch } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { assertTemplateNameAvailable, verifyIsTemplate } from '../shared/template-helpers';

export const AdminRenameTemplateSchema = z.object({
  templateId: z.string().uuid(),
  newName: z.string().trim().min(1),
});

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

export const index = wrapHandler(
  'admin-rename-template',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    try {
      const validatedInput = validateWithSchema(AdminRenameTemplateSchema, input);

      const { secrets } = validatedInput;
      m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
      const oystehr = createClinicalOystehrClient(m2mToken, secrets);

      const result = await performEffect(validatedInput, oystehr);

      return {
        statusCode: 200,
        body: JSON.stringify(result),
      };
    } catch (error: unknown) {
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, input.secrets);
      return topLevelCatch('admin-rename-template', error, ENVIRONMENT);
    }
  }
);

const performEffect = async (
  validatedInput: AdminRenameTemplateInput & Pick<ZambdaInput, 'secrets'>,
  oystehr: Oystehr
): Promise<{ message: string; templateId: string; newName: string }> => {
  const { templateId, newName } = validatedInput;

  const templateList = await oystehr.fhir.get<List>({
    resourceType: 'List',
    id: templateId,
  });

  verifyIsTemplate(templateList, templateId);

  // Reject renaming onto a name another global template already uses, so apply-template never finds
  // two templates with the same title (HOST-1262). Exclude this template so a case-only rename of
  // its own title isn't blocked by matching itself.
  await assertTemplateNameAvailable(oystehr, newName, { excludeTemplateId: templateId });

  templateList.title = newName;

  await oystehr.fhir.update<List>(templateList);

  return {
    message: `Template renamed to "${newName}" successfully`,
    templateId,
    newName,
  };
};

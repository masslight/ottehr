import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Basic } from 'fhir/r4b';
import { DeleteBillingTagInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { countTagUsage, createBillingClient, isSystemTag, TAG_CODE_SYSTEM } from '../shared';

export type DeleteBillingTagParams = ValidatedZambdaInput<typeof DeleteBillingTagInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'delete-billing-tag';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(DeleteBillingTagInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(oystehr: Oystehr, params: DeleteBillingTagParams): Promise<{ deleted: true }> {
  const tagBundle = await oystehr.fhir.search<Basic>({
    resourceType: 'Basic',
    params: [
      { name: '_id', value: params.tagId },
      { name: 'code', value: `${TAG_CODE_SYSTEM}|tag` },
    ],
  });
  const tag = tagBundle.unbundle()[0];
  if (!tag) throw FHIR_RESOURCE_NOT_FOUND('Basic');
  if (isSystemTag(tag)) {
    throw INVALID_INPUT_ERROR('Cannot delete system-level tags');
  }

  const tagName = tag.code?.text ?? '';
  if (tagName) {
    const usage = (await countTagUsage(oystehr, [tagName])).get(tagName);
    if (usage === undefined) {
      throw INVALID_INPUT_ERROR('Unable to verify tag usage — FHIR server did not return a total count');
    }
    if (usage > 0) {
      throw INVALID_INPUT_ERROR('Cannot delete tag — it is associated with one or more claims or ERAs');
    }
  }

  await oystehr.fhir.delete({ resourceType: 'Basic', id: params.tagId });
  return { deleted: true };
}

import {
  isClaimSearchV2Body,
  SearchBillingClaimsInputSchema,
  SearchBillingClaimsInputV2Schema,
  SearchBillingClaimsRequest,
} from 'utils/lib/types/data/billing/billing.schemas';
import { MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { validateJsonBody } from '../../shared/helpers';
import { ZambdaInput } from '../../shared/types/common';
import { safeValidate } from '../../shared/validation';

export type SearchBillingClaimsParams = SearchBillingClaimsRequest & {
  secrets: ZambdaInput['secrets'];
};

export function validateRequestParameters(input: ZambdaInput): SearchBillingClaimsParams {
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;
  if (!input.body) return { secrets: input.secrets };

  const body = validateJsonBody(input);
  // A body carrying `filters` is V2; it's parsed strictly, so V1 filters sent with it are refused.
  const data: SearchBillingClaimsRequest = isClaimSearchV2Body(body)
    ? safeValidate(SearchBillingClaimsInputV2Schema, body)
    : safeValidate(SearchBillingClaimsInputSchema, body);

  return {
    ...data,
    secrets: input.secrets,
  };
}

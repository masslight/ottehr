import {
  ExportBillingClaimsInputSchema,
  ExportBillingClaimsInputV2Schema,
  ExportBillingClaimsRequest,
  GetBillingClaimsExportStatusInput,
  GetBillingClaimsExportStatusInputSchema,
  isClaimSearchV2Body,
} from 'utils/lib/types/data/billing/billing.schemas';
import { MISSING_REQUEST_BODY, MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { validateJsonBody } from '../../shared/helpers';
import { ZambdaInput } from '../../shared/types/common';
import { safeValidate } from '../../shared/validation';

export type ExportBillingClaimsParams = (ExportBillingClaimsRequest | GetBillingClaimsExportStatusInput) & {
  secrets: ZambdaInput['secrets'];
};

export function validateRequestParameters(input: ZambdaInput): ExportBillingClaimsParams {
  if (!input.body) throw MISSING_REQUEST_BODY;
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;

  const body = validateJsonBody(input);

  if (body?.taskId) {
    return {
      ...safeValidate(GetBillingClaimsExportStatusInputSchema, body),
      secrets: input.secrets,
    };
  }

  const filters: ExportBillingClaimsRequest = isClaimSearchV2Body(body)
    ? safeValidate(ExportBillingClaimsInputV2Schema, body)
    : safeValidate(ExportBillingClaimsInputSchema, body);
  return {
    ...filters,
    secrets: input.secrets,
  };
}

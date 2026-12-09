import { EXPORT_CLAIMS_FILTERS_CODE } from 'utils/lib/types/data/billing/billing.constants';
import {
  ExportBillingClaimsInputSchema,
  ExportBillingClaimsInputV2Schema,
  ExportBillingClaimsRequest,
  isClaimSearchV2Body,
} from 'utils/lib/types/data/billing/billing.schemas';
import { MISSING_REQUEST_BODY, MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { ZambdaInput } from '../../../shared/types/common';
import { safeValidate } from '../../../shared/validation';
import { TaskSubscriptionInput } from '../validateRequestParameters';

export type ExportBillingClaimsCsvParams = ExportBillingClaimsRequest & {
  taskId: string;
  secrets: ZambdaInput['secrets'];
};

export function validateRequestParameters(input: TaskSubscriptionInput): ExportBillingClaimsCsvParams {
  if (!input.task) throw MISSING_REQUEST_BODY;
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;

  const taskId = input.task.id;
  if (!taskId) throw new Error('Task id is not found in the input task');

  const filters = input.task.input?.find(
    (taskInput) => taskInput.type?.coding?.some((coding) => coding.code === EXPORT_CLAIMS_FILTERS_CODE)
  )?.valueString;

  // The Task keeps the export request as sent: V2 when it carries `filters`.
  const body: unknown = filters ? JSON.parse(filters) : {};
  const data: ExportBillingClaimsRequest = isClaimSearchV2Body(body)
    ? safeValidate(ExportBillingClaimsInputV2Schema, body)
    : safeValidate(ExportBillingClaimsInputSchema, body);

  return {
    ...data,
    taskId,
    secrets: input.secrets,
  };
}

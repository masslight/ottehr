import { GetBillingPatientMessagesInputSchema } from 'utils/lib/types/api/billing-patient-messages.types';
import { MISCONFIGURED_ENVIRONMENT_ERROR } from 'utils/lib/types/errors';
import { isOutreachInBillingApp } from '../../shared/invoice-tasks';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';

export function validateRequestParameters(
  input: ZambdaInput
): ValidatedZambdaInput<typeof GetBillingPatientMessagesInputSchema> {
  const params = validateWithSchema(GetBillingPatientMessagesInputSchema, input);
  if (!isOutreachInBillingApp(params.secrets)) {
    throw MISCONFIGURED_ENVIRONMENT_ERROR('Outreach is not enabled in the billing app');
  }
  return params;
}

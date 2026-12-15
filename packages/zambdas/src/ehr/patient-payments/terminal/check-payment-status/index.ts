import { APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { getStripeAccountForAppointmentOrEncounter } from 'utils/lib/fhir/payments';
import {
  CheckPatientPaymentTerminalStatusInput,
  CheckPatientPaymentTerminalStatusResponse,
  TerminalPaymentActionStatus,
} from 'utils/lib/types/api/patient-payment-types';
import { INVALID_INPUT_ERROR, MISSING_REQUEST_BODY, MISSING_REQUIRED_PARAMETERS } from 'utils/lib/types/errors';
import { isValidUUID } from 'utils/lib/validation/helper';
import { checkOrCreateM2MClientToken } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { lambdaResponse } from '../../../../shared/lambda';
import { wrapHandler } from '../../../../shared/sentry';
import { getStripeClient } from '../../../../shared/stripeIntegration';
import { ZambdaInput } from '../../../../shared/types/common';
import { safeJsonParse } from '../../../../shared/validation';

const ZAMBDA_NAME = 'patient-payments-terminal-check-payment-status';

let oystehrM2MClientToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);

  oystehrM2MClientToken = await checkOrCreateM2MClientToken(oystehrM2MClientToken, input.secrets);

  const oystehrClient = createClinicalOystehrClient(oystehrM2MClientToken, input.secrets);
  const stripeAccount = await getStripeAccountForAppointmentOrEncounter(
    { encounterId: validatedParameters.encounterId },
    oystehrClient
  );

  const stripeClient = getStripeClient(input.secrets);

  // Retrieve the reader to check the action status
  const readerResponse = await stripeClient.terminal.readers.retrieve(validatedParameters.readerId, {
    stripeAccount,
  });

  if ((readerResponse as Stripe.Terminal.DeletedReader).deleted) {
    throw new Error('Terminal reader has been deleted.');
  }

  const reader = readerResponse as Stripe.Terminal.Reader;

  const actionStatus: TerminalPaymentActionStatus =
    (reader.action?.status as TerminalPaymentActionStatus) ?? 'in_progress';

  const response: CheckPatientPaymentTerminalStatusResponse = {
    actionStatus,
    failureCode: reader.action?.failure_code ?? null,
    failureMessage: reader.action?.failure_message ?? null,
  };

  return lambdaResponse(200, response);
});

const validateRequestParameters = (input: ZambdaInput): CheckPatientPaymentTerminalStatusInput => {
  if (!input.body) {
    throw MISSING_REQUEST_BODY;
  }

  const { encounterId, readerId } = safeJsonParse(input.body);

  const missingParams: string[] = [];
  if (!encounterId) {
    missingParams.push('encounterId');
  }
  if (!readerId) {
    missingParams.push('readerId');
  }

  if (missingParams.length > 0) {
    throw MISSING_REQUIRED_PARAMETERS(missingParams);
  }

  if (!isValidUUID(encounterId)) {
    throw INVALID_INPUT_ERROR('"encounterId" must be a valid UUID.');
  }
  if (typeof readerId !== 'string' || !readerId.startsWith('tmr_')) {
    throw INVALID_INPUT_ERROR('"readerId" must be a valid Stripe Terminal Reader ID.');
  }

  return {
    encounterId,
    readerId,
  };
};

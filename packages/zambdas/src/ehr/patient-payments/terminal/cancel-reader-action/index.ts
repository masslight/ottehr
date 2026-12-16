import { APIGatewayProxyResult } from 'aws-lambda';
import { getStripeAccountForAppointmentOrEncounter } from 'utils/lib/fhir/payments';
import {
  CancelTerminalReaderActionInput,
  CancelTerminalReaderActionResponse,
} from 'utils/lib/types/api/patient-payment-types';
import {
  INVALID_INPUT_ERROR,
  isStripeTerminalReaderBusyError,
  MISSING_REQUEST_BODY,
  MISSING_REQUIRED_PARAMETERS,
  TERMINAL_READER_BUSY_ERROR,
} from 'utils/lib/types/errors';
import { isValidUUID } from 'utils/lib/validation/helper';
import { checkOrCreateM2MClientToken } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import { lambdaResponse } from '../../../../shared/lambda';
import { wrapHandler } from '../../../../shared/sentry';
import { getStripeClient } from '../../../../shared/stripeIntegration';
import { ZambdaInput } from '../../../../shared/types/common';
import { safeJsonParse } from '../../../../shared/validation';

const ZAMBDA_NAME = 'patient-payments-terminal-cancel-reader-action';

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

  try {
    await stripeClient.terminal.readers.cancelAction(validatedParameters.readerId, {
      stripeAccount,
    });
  } catch (error) {
    if (isStripeTerminalReaderBusyError(error)) {
      throw TERMINAL_READER_BUSY_ERROR;
    }
    throw error;
  }

  const response: CancelTerminalReaderActionResponse = {
    success: true,
  };

  return lambdaResponse(200, response);
});

const validateRequestParameters = (input: ZambdaInput): CancelTerminalReaderActionInput => {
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

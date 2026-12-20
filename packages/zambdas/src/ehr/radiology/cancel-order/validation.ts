import Oystehr from '@oystehr/sdk';
import { ServiceRequest } from 'fhir/r4b';
import { isDeletedServiceRequest } from 'utils/lib/helpers/order-status.helper';
import { Secrets } from 'utils/lib/secrets';
import { CancelRadiologyOrderZambdaInput, CancelRadiologyOrderZambdaInputSchema } from 'utils/lib/types/api/radiology';
import { validateJsonBody } from '../../../shared/helpers';
import { ZambdaInput } from '../../../shared/types/common';
import { safeValidate } from '../../../shared/validation';
import { ValidatedInput } from '.';

export const validateInput = async (input: ZambdaInput, oystehr: Oystehr): Promise<ValidatedInput> => {
  const { body: validatedBody, serviceRequest } = await validateBody(input, oystehr);

  const callerAccessToken = input.headers.Authorization.replace('Bearer ', '');
  if (callerAccessToken == null) {
    throw new Error('Caller access token is required');
  }

  return {
    body: validatedBody,
    callerAccessToken,
    serviceRequest,
  };
};

const validateBody = async (
  input: ZambdaInput,
  oystehr: Oystehr
): Promise<{ body: CancelRadiologyOrderZambdaInput; serviceRequest: ServiceRequest }> => {
  const { serviceRequestId } = safeValidate(CancelRadiologyOrderZambdaInputSchema, validateJsonBody(input));

  let serviceRequest: ServiceRequest;
  try {
    serviceRequest = await oystehr.fhir.get<ServiceRequest>({
      resourceType: 'ServiceRequest',
      id: serviceRequestId,
    });
  } catch (error) {
    if (error instanceof Error) {
      console.log('Error fetching ServiceRequest in validate body: ', error.message);
    }
    throw new Error('Error fetching ServiceRequest in validate body');
  }

  if (isDeletedServiceRequest(serviceRequest)) {
    throw new Error('Order has already been canceled and cannot be canceled again');
  }

  return {
    body: { serviceRequestId },
    serviceRequest,
  };
};

export const validateSecrets = (secrets: Secrets | null): Secrets => {
  if (!secrets) {
    throw new Error('Secrets are required');
  }

  const {
    ADVAPACS_CLIENT_ID,
    ADVAPACS_CLIENT_SECRET,
    AUTH0_ENDPOINT,
    AUTH0_CLIENT,
    AUTH0_SECRET,
    AUTH0_AUDIENCE,
    FHIR_API,
    PROJECT_API,
  } = secrets;
  // ADVAPACS_* are intentionally NOT required here: external (print-only) orders never reach AdvaPACS,
  // so projects without an AdvaPACS integration must still be able to cancel them.
  if (!AUTH0_ENDPOINT || !AUTH0_CLIENT || !AUTH0_SECRET || !AUTH0_AUDIENCE || !FHIR_API || !PROJECT_API) {
    throw new Error('Missing required secrets');
  }
  return {
    ADVAPACS_CLIENT_ID,
    ADVAPACS_CLIENT_SECRET,
    AUTH0_ENDPOINT,
    AUTH0_CLIENT,
    AUTH0_SECRET,
    AUTH0_AUDIENCE,
    FHIR_API,
    PROJECT_API,
  };
};

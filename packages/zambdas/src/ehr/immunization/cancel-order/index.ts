import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { MedicationAdministration } from 'fhir/r4b';
import { mapFhirToOrderStatus, mapOrderStatusToFhir } from 'utils/lib/fhir/medication-administration';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { replaceOperation } from 'utils/lib/helpers/operations';
import {
  CancelImmunizationOrderRequest,
  CancelImmunizationOrderResponse,
} from 'utils/lib/types/data/immunization/types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { createBillingClient } from '../../../billing/shared';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient, validateJsonBody } from '../../../shared/helpers';
import { administrationLotKey } from '../../../shared/medication-inventory';
import { makeOrderDeleteRequests } from '../../../shared/medication-order-delete';
import { getMyPractitionerId } from '../../../shared/practitioners';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { syncVaccineStock } from '../vaccine-stock';

let m2mToken: string;

const ZAMBDA_NAME = 'cancel-immunization-order';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  const billingOystehr = createBillingClient(m2mToken, validatedParameters.secrets);
  const userToken = input.headers.Authorization.replace('Bearer ', '');
  const validatedInput = await complexValidation(oystehr, validatedParameters, userToken);
  const response = await cancelImmunizationOrder(oystehr, billingOystehr, validatedParameters, validatedInput);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export interface CancelImmunizationOrderValidationOutput {
  userPractitionerId: string;
  medicationAdministration: MedicationAdministration;
}

async function complexValidation(
  oystehr: Oystehr,
  input: CancelImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'>,
  userToken: string
): Promise<CancelImmunizationOrderValidationOutput> {
  const [userPractitionerIdResult, medicationAdministrationResult] = await Promise.allSettled([
    getMyPractitionerId(userToken, input.secrets),
    oystehr.fhir.get<MedicationAdministration>({
      resourceType: 'MedicationAdministration',
      id: input.orderId,
    }),
  ]);
  return {
    userPractitionerId: settledValueOrThrow(userPractitionerIdResult),
    medicationAdministration: settledValueOrThrow(medicationAdministrationResult),
  };
}

export async function cancelImmunizationOrder(
  oystehr: Oystehr,
  billingOystehr: Oystehr,
  input: CancelImmunizationOrderRequest,
  { userPractitionerId, medicationAdministration }: CancelImmunizationOrderValidationOutput
): Promise<CancelImmunizationOrderResponse> {
  const { orderId } = input;
  const currentStatus = mapFhirToOrderStatus(medicationAdministration);
  if (currentStatus === 'cancelled') {
    throw new Error(`Can't cancel order in "${currentStatus}" status`);
  }

  const patchOperations = [replaceOperation('/status', mapOrderStatusToFhir('cancelled'))];

  const cleanup = await makeOrderDeleteRequests(oystehr, billingOystehr, medicationAdministration);
  await oystehr.fhir.transaction({
    requests: [
      getPatchBinary({ resourceType: 'MedicationAdministration', resourceId: orderId, patchOperations }),
      ...cleanup.requests,
    ],
  });
  const stockWarnings = await syncVaccineStock(
    oystehr,
    orderId,
    `Practitioner/${userPractitionerId}`,
    administrationLotKey(medicationAdministration)
  );
  return {
    retainedCptCodes: cleanup.retainedCptCodes,
    billingReviewRequired: cleanup.billingReviewRequired,
    ...stockWarnings,
  };
}

export function validateRequestParameters(
  input: ZambdaInput
): CancelImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'> {
  const { orderId } = validateJsonBody(input);

  if (!orderId) {
    throw new Error(`Missing orderId field`);
  }

  return {
    orderId,
    secrets: input.secrets,
  };
}

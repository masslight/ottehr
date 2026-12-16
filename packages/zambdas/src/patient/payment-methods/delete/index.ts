import { APIGatewayProxyResult } from 'aws-lambda';
import { STRIPE_RESOURCE_ACCESS_NOT_AUTHORIZED_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { lambdaResponse } from '../../../shared/lambda';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { getStripeClient, validateUserHasAccessToPatientAccount } from '../helpers';
import { complexValidation, validateRequestParameters } from './validateRequestParameters';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2MClientToken: string;
export const index = wrapHandler('del-payment-method', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  let validatedParameters: ReturnType<typeof validateRequestParameters>;
  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    console.log(error);
    return lambdaResponse(400, { message: error.message });
  }

  const { beneficiaryPatientId, appointmentId, paymentMethodId, secrets } = validatedParameters;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  m2MClientToken = await checkOrCreateM2MClientToken(m2MClientToken, secrets);

  const oystehrClient = createClinicalOystehrClient(m2MClientToken, secrets);

  void (await validateUserHasAccessToPatientAccount(
    { beneficiaryPatientId, secrets, zambdaInput: input },
    oystehrClient
  ));

  const stripeClient = getStripeClient(secrets);

  // check if payment method is assigned to the customer to begin with, before updating the
  // customer invoice settings
  const { stripeCustomerId, paymentMethod } = await complexValidation({
    patientId: beneficiaryPatientId,
    appointmentId,
    paymentMethodId,
    oystehrClient,
    stripeClient,
  });
  if (paymentMethod !== undefined && paymentMethod.customer === stripeCustomerId) {
    const detachedPaymentMethod = await stripeClient.paymentMethods.detach(paymentMethodId);
    console.log(
      `Payment method (${detachedPaymentMethod.id}) successfully detached from customer (${paymentMethod.customer}).`
    );
  } else {
    console.error(
      `Stripe payment method with ID ${paymentMethod.id} belongs to ${paymentMethod.customer} and not ${stripeCustomerId}`
    );
    throw STRIPE_RESOURCE_ACCESS_NOT_AUTHORIZED_ERROR;
  }

  return lambdaResponse(204, null);
});

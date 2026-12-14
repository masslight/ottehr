import Oystehr from '@oystehr/sdk';
import Stripe from 'stripe';
import { Secrets } from 'utils/lib/secrets';
import { PaymentMethodDeleteParameters } from 'utils/lib/types/data/payment/payment-method-types';
import { MISSING_REQUEST_BODY } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { z } from 'zod';
import { ZambdaInput } from '../../../shared/types/common';
import { safeJsonParse, safeValidate } from '../../../shared/validation';
import { getStripeCustomerId } from '../helpers';

const PaymentMethodDeleteBodySchema = z.object({
  beneficiaryPatientId: z.string().min(1),
  paymentMethodId: z.string().min(1),
  appointmentId: z.string().uuid(),
});

export function validateRequestParameters(
  input: ZambdaInput
): PaymentMethodDeleteParameters & { secrets: Secrets | null } {
  if (!input.body) {
    throw MISSING_REQUEST_BODY;
  }

  const { beneficiaryPatientId, paymentMethodId, appointmentId } = safeValidate(
    PaymentMethodDeleteBodySchema,
    safeJsonParse(input.body)
  );

  return {
    beneficiaryPatientId,
    paymentMethodId,
    appointmentId,
    secrets: input.secrets,
  };
}

interface ComplexValidationInput {
  patientId: string;
  appointmentId: string;
  paymentMethodId: string;
  oystehrClient: Oystehr;
  stripeClient: Stripe;
}
export async function complexValidation(input: ComplexValidationInput): Promise<{
  stripeCustomerId: string;
  stripeAccount: string | undefined;
  paymentMethod: Stripe.PaymentMethod;
}> {
  const [customerResult, paymentMethodResult] = await Promise.allSettled([
    getStripeCustomerId(input),
    input.stripeClient.paymentMethods.retrieve(input.paymentMethodId),
  ]);
  const customer = settledValueOrThrow(customerResult);
  return { ...customer, paymentMethod: settledValueOrThrow(paymentMethodResult) };
}

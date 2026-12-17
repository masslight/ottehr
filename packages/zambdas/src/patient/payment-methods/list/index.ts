import { APIGatewayProxyResult } from 'aws-lambda';
import { Account } from 'fhir/r4b';
import { DateTime } from 'luxon';
import Stripe from 'stripe';
import { getStripeCustomerIdFromAccount } from 'utils/lib/fhir/helpers';
import { getStripeAccountForAppointmentOrEncounter } from 'utils/lib/fhir/payments';
import { CreditCardInfo, ListPaymentMethodsZambdaOutput } from 'utils/lib/types/data/payment/payment-method-types';
import { checkForStripeCustomerDeletedError, FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { getAccountAndCoverageResourcesForPatient } from '../../../ehr/shared/harvest';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { lambdaResponse } from '../../../shared/lambda';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { getStripeClient, validateUserHasAccessToPatientAccount } from '../helpers';
import { validateRequestParameters } from './validateRequestParameters';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrM2MClientToken: string;
export const index = wrapHandler('payment-list', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  let validatedParameters: ReturnType<typeof validateRequestParameters>;
  try {
    validatedParameters = validateRequestParameters(input);
  } catch (error: any) {
    console.log(error);
    return lambdaResponse(400, { message: error.message });
  }

  const { beneficiaryPatientId, appointmentId, secrets } = validatedParameters;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  if (!oystehrM2MClientToken) {
    console.log('getting m2m token for service calls');
    oystehrM2MClientToken = await getAuth0Token(secrets); // keeping token externally for reuse
  } else {
    console.log('already have a token, no need to update');
  }

  const oystehrClient = createClinicalOystehrClient(oystehrM2MClientToken, secrets);
  void (await validateUserHasAccessToPatientAccount(
    { beneficiaryPatientId, secrets, zambdaInput: input },
    oystehrClient
  ));

  const stripeClient = getStripeClient(secrets);

  const [stripeAccountResult, accountResourcesResult] = await Promise.allSettled([
    getStripeAccountForAppointmentOrEncounter({ appointmentId }, oystehrClient),
    getAccountAndCoverageResourcesForPatient(beneficiaryPatientId, oystehrClient),
  ]);
  const stripeAccount = settledValueOrThrow(stripeAccountResult);
  const accountResources = settledValueOrThrow(accountResourcesResult);
  const account: Account | undefined = accountResources.account;

  if (!account?.id) {
    throw FHIR_RESOURCE_NOT_FOUND('Account');
  }
  const output: ListPaymentMethodsZambdaOutput = { cards: [] };
  const customerId = account ? getStripeCustomerIdFromAccount(account, stripeAccount) : undefined;

  // we're performing effect at this point...
  try {
    if (customerId !== undefined) {
      const [customerResult, paymentMethodsResponseResult] = await Promise.allSettled([
        stripeClient.customers.retrieve(
          customerId,
          {
            expand: ['invoice_settings.default_payment_method', 'sources'],
          },
          {
            stripeAccount, // Connected account ID if any
          }
        ),
        stripeClient.customers.listPaymentMethods(
          customerId,
          {
            type: 'card',
          },
          {
            stripeAccount, // Connected account ID if any
          }
        ),
      ]);
      const customer = settledValueOrThrow(customerResult);
      const paymentMethodsResponse = settledValueOrThrow(paymentMethodsResponseResult);
      const paymentMethods = paymentMethodsResponse?.data;
      console.log('payment methods', paymentMethods, JSON.stringify(customer, null, 2));
      if (
        customer !== undefined &&
        customer.deleted !== true &&
        customer.invoice_settings?.default_payment_method !== undefined &&
        customer.invoice_settings?.default_payment_method !== null
      ) {
        const defaultPaymentMethod: Stripe.PaymentMethod = customer.invoice_settings
          ?.default_payment_method as Stripe.PaymentMethod;
        if (
          defaultPaymentMethod !== undefined &&
          defaultPaymentMethod.type === 'card' &&
          defaultPaymentMethod.card !== undefined
        ) {
          const allCards = paymentMethods.map((pm) => {
            return {
              id: pm.id,
              brand: pm.card!.brand,
              expMonth: pm.card!.exp_month,
              expYear: pm.card!.exp_year,
              lastFour: pm.card!.last4,
              default: pm.id === defaultPaymentMethod.id,
            };
          });
          console.log('all cards', allCards);
          output.cards = filterExpired(allCards).sort((a, b) => {
            if (a.default && !b.default) {
              return -1;
            }
            if (!a.default && b.default) {
              return 1;
            }
            return 0;
          });
        } else {
          console.log('no default payment method found');
        }
      } else {
        console.log('no default payment method found in customer invoice settings');
      }
    }
  } catch (stripeError: any) {
    throw checkForStripeCustomerDeletedError(stripeError);
  }

  return lambdaResponse(200, output);
});

const filterExpired = (cardList: CreditCardInfo[]): CreditCardInfo[] => {
  const isExpired = (month: number, year: number): boolean => {
    const today = DateTime.now();
    const expDay = DateTime.fromObject({ year, month }).endOf('month');
    return expDay < today;
  };
  return cardList.filter((card) => {
    return !isExpired(card.expMonth, card.expYear);
  });
};

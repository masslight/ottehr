import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { Operation } from 'fast-json-patch';
import { Account, FhirResource, Identifier, Patient, PaymentNotice, RelatedPerson } from 'fhir/r4b';
import Stripe from 'stripe';
import { PAYMENT_VOID_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { getStripeCustomerIdFromAccount } from 'utils/lib/fhir/helpers';
import { getEmailForIndividual, getFullName } from 'utils/lib/fhir/patient';
import {
  buildPaymentVoidExtension,
  mergeStripeRefundsWithStored,
  parsePaymentRefundsFromNotice,
  PaymentVoidInfo,
  upsertPaymentRefundsExtension,
} from 'utils/lib/fhir/paymentRefunds';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { PaymentRefundDTO } from 'utils/lib/types/api/patient-payment-types';
import { makeStripeCustomerId } from '../patient/payment-methods/helpers';

export interface StripeEnvironmentConfig {
  publicKey: string;
  secretKey: string;
}

export interface StripeEnvironment extends StripeEnvironmentConfig {
  paymentMethodTypes: string;
  apiVersion: string;
}

const validateStripeEnvironment = (secrets: Secrets | null): StripeEnvironment => {
  const secretKey = getSecret(SecretsKeys.STRIPE_SECRET_KEY, secrets);
  const publicKey = getSecret(SecretsKeys.STRIPE_PUBLIC_KEY, secrets);

  if (!secretKey) {
    throw '"STRIPE_SECRET_KEY" environment variable was not set.';
  }
  if (!publicKey) {
    throw '"STRIPE_PUBLIC_KEY" environment variable was not set.';
  }

  return {
    publicKey,
    secretKey,
    paymentMethodTypes: 'card',
    apiVersion: '2024-04-10',
  };
};

export function getStripeClient(secrets: Secrets | null, options?: { timeoutMs?: number }): Stripe {
  const env = validateStripeEnvironment(secrets);
  return new Stripe(env.secretKey, {
    // @ts-expect-error default api version older than sdk
    apiVersion: env.apiVersion,
    // SDK default is 80s per request
    ...(options?.timeoutMs !== undefined && { timeout: options.timeoutMs }),
  });
}

// Spaces out request starts so bulk crawls stay well under Stripe's rate limits
// (100 req/s live mode, 25 req/s test mode). Shared across all throttled clients in a warm container.
const STRIPE_MIN_REQUEST_SPACING_MS = 60; // ~16 req/s
let stripeNextRequestAt = 0;
const throttledStripeFetch: typeof fetch = async (input, init) => {
  const now = Date.now();
  const startAt = Math.max(now, stripeNextRequestAt);
  stripeNextRequestAt = startAt + STRIPE_MIN_REQUEST_SPACING_MS;
  if (startAt > now) await new Promise<void>((resolve) => setTimeout(resolve, startAt - now));
  // zambda-permissions: covered -- the Stripe SDK sends its requests here, to Stripe with the Stripe key from secrets
  return fetch(input, init);
};

// For high-request-volume flows (report crawls): throttles request rate and retries transient
// failures (including 429s) at the SDK level.
export function getRateLimitedStripeClient(secrets: Secrets | null): Stripe {
  const env = validateStripeEnvironment(secrets);
  return new Stripe(env.secretKey, {
    // @ts-expect-error default api version older than sdk
    apiVersion: env.apiVersion,
    maxNetworkRetries: 2,
    httpClient: Stripe.createFetchHttpClient(throttledStripeFetch),
  });
}

export const STRIPE_PAYMENT_ID_SYSTEM = 'https://fhir.oystehr.com/PaymentIdSystem/stripe';
export const makeBusinessIdentifierForStripePayment = (stripePaymentId: string): Identifier => {
  return {
    system: STRIPE_PAYMENT_ID_SYSTEM,
    value: stripePaymentId,
  };
};

export const STRIPE_METADATA_KEYS = {
  patientId: 'oystehr_patient_id',
  encounterId: 'oystehr_encounter_id',
  legacyEncounterId: 'encounterId',
  invoiceId: 'oystehr_invoice_id',
  organizationId: 'oystehr_organization_id',
  // set on charges the EHR takes: the EHR payment id, and the PaymentNotice it reserved for the charge
  ehrPaymentId: 'oystehr_ehr_payment_id',
  ehrPaymentNoticeId: 'oystehr_ehr_payment_notice_id',
  // set with invoiceId on charges billing takes for a non-insurance payer invoice
  invoicePaymentId: 'oystehr_invoice_payment_id',
} as const;

// Stripe refuses a key that another request is using, or used with other parameters: that request is
// charging the payment, or charged the card with other parameters.
export const isIdempotencyConflict = (error: unknown): boolean => {
  const stripeError = error as { type?: string; rawType?: string; code?: string } | undefined;
  return (
    stripeError?.type === 'StripeIdempotencyError' ||
    stripeError?.rawType === 'idempotency_error' ||
    stripeError?.code === 'idempotency_key_in_use'
  );
};

export const encounterIdFromStripeMetadata = (metadata: Stripe.Metadata | null | undefined): string | undefined =>
  metadata?.[STRIPE_METADATA_KEYS.encounterId] || metadata?.[STRIPE_METADATA_KEYS.legacyEncounterId] || undefined;

export const patientIdFromStripeMetadata = (metadata: Stripe.Metadata | null | undefined): string | undefined =>
  metadata?.[STRIPE_METADATA_KEYS.patientId] || undefined;

export const ehrPaymentIdFromStripeMetadata = (metadata: Stripe.Metadata | null | undefined): string | undefined =>
  metadata?.[STRIPE_METADATA_KEYS.ehrPaymentId] || undefined;

export const ehrPaymentNoticeIdFromStripeMetadata = (
  metadata: Stripe.Metadata | null | undefined
): string | undefined => metadata?.[STRIPE_METADATA_KEYS.ehrPaymentNoticeId] || undefined;

export const invoicePaymentFromStripeMetadata = (
  metadata: Stripe.Metadata | null | undefined
): { invoiceId: string; paymentId: string } | undefined => {
  const invoiceId = metadata?.[STRIPE_METADATA_KEYS.invoiceId];
  const paymentId = metadata?.[STRIPE_METADATA_KEYS.invoicePaymentId];
  return invoiceId && paymentId
    ? {
        invoiceId,
        paymentId,
      }
    : undefined;
};

export const stripeEncounterMetadata = (params: { encounterId: string; patientId: string }): Stripe.MetadataParam => ({
  [STRIPE_METADATA_KEYS.patientId]: params.patientId,
  [STRIPE_METADATA_KEYS.encounterId]: params.encounterId,
});

export const stripeEncounterMetadataQuery = (encounterId: string): string =>
  `metadata['${STRIPE_METADATA_KEYS.legacyEncounterId}']:"${encounterId}" OR ` +
  `metadata['${STRIPE_METADATA_KEYS.encounterId}']:"${encounterId}"`;

export const stripeRefundToDTO = (refund: Stripe.Refund): PaymentRefundDTO => ({
  stripeRefundId: refund.id,
  amountInCents: refund.amount ?? 0,
  dateISO: new Date(refund.created * 1000).toISOString(),
  status: refund.status ?? undefined,
  // refunds issued from the EHR carry the staff-selected reason (and notes) in metadata
  reason: refund.metadata?.reason ?? refund.reason ?? undefined,
  notes: refund.metadata?.notes ?? undefined,
  refundedBy: refund.metadata?.refundedBy ?? undefined,
  refundedByReference: refund.metadata?.refundedByReference ?? undefined,
  operationKey: refund.metadata?.operationKey ?? undefined,
});

// A record written in the same transaction as a notice change, like the billing app's claim history
// entry; null when the change needs none.
export type PaymentNoticeChangeRecorder = (
  before: PaymentNotice,
  after: PaymentNotice
) => BatchInputRequest<FhirResource> | null;

const patchPaymentNotice = async (
  oystehr: Oystehr,
  change: { id: string; before: PaymentNotice; after: PaymentNotice; operations: Operation[] },
  recordChange?: PaymentNoticeChangeRecorder
): Promise<void> => {
  const record = recordChange?.(change.before, change.after);
  await oystehr.fhir.transaction<FhirResource>({
    requests: [
      {
        method: 'PATCH',
        url: `/PaymentNotice/${change.id}`,
        operations: change.operations,
      },
      ...(record ? [record] : []),
    ],
  });
};

// Stamps refund state onto the original PaymentNotice so consumers can read it from FHIR without Stripe.
// Locally recorded (manual/external) refunds already stamped on the notice always survive the re-stamp,
// since Stripe's refund list never contains them; removeIds drops specific local entries intentionally.
export const applyRefundsToPaymentNotice = async (
  oystehr: Oystehr,
  notice: PaymentNotice,
  refunds: PaymentRefundDTO[],
  removeIds?: string[],
  recordChange?: PaymentNoticeChangeRecorder
): Promise<void> => {
  if (!notice.id) return;
  const existing = parsePaymentRefundsFromNotice(notice);
  const merged = mergeStripeRefundsWithStored(existing, refunds, removeIds);
  if (merged.length === 0 && !existing) return;
  const canonical = (list: PaymentRefundDTO[]): string =>
    JSON.stringify([...list].sort((a, b) => a.stripeRefundId.localeCompare(b.stripeRefundId)));
  if (existing && canonical(existing) === canonical(merged)) return;

  const updatedExtensions = upsertPaymentRefundsExtension(notice.extension, merged);
  await patchPaymentNotice(
    oystehr,
    {
      id: notice.id,
      before: notice,
      after: {
        ...notice,
        extension: updatedExtensions.length > 0 ? updatedExtensions : undefined,
      },
      operations: [
        // optimistic lock: fail if the notice changed since it was read, so a stale
        // concurrent write can't silently drop another request's refund entry
        ...(notice.meta?.versionId
          ? [{ op: 'test' as const, path: '/meta/versionId', value: notice.meta.versionId }]
          : []),
        // FHIR forbids empty arrays, so an emptied extension list must be removed, not replaced
        updatedExtensions.length === 0
          ? { op: 'remove' as const, path: '/extension' }
          : {
              op: notice.extension !== undefined ? ('replace' as const) : ('add' as const),
              path: '/extension',
              value: updatedExtensions,
            },
      ],
    },
    recordChange
  );
};

// Cancels a PaymentNotice and stamps the void extension; no-op when already cancelled.
export const voidPaymentNotice = async (
  oystehr: Oystehr,
  notice: PaymentNotice,
  voidInfo: PaymentVoidInfo,
  recordChange?: PaymentNoticeChangeRecorder
): Promise<void> => {
  if (!notice.id || notice.status === 'cancelled') return;
  const extension = [
    ...(notice.extension ?? []).filter((ext) => ext.url !== PAYMENT_VOID_EXTENSION_URL),
    buildPaymentVoidExtension(voidInfo),
  ];
  await patchPaymentNotice(
    oystehr,
    {
      id: notice.id,
      before: notice,
      after: {
        ...notice,
        status: 'cancelled',
        extension,
      },
      operations: [
        // optimistic lock: the extension array is rebuilt from this snapshot, so a concurrent
        // refund stamp must fail this patch instead of being silently overwritten
        ...(notice.meta?.versionId
          ? [{ op: 'test' as const, path: '/meta/versionId', value: notice.meta.versionId }]
          : []),
        { op: 'replace', path: '/status', value: 'cancelled' },
        { op: notice.extension !== undefined ? 'replace' : 'add', path: '/extension', value: extension },
      ],
    },
    recordChange
  );
};

// For reconciliation flows (webhook re-stamps) where losing the write to an unrelated concurrent
// update is worse than staleness: re-reads the notice and re-merges on version conflict.
export const applyRefundsToPaymentNoticeWithRetry = async (
  oystehr: Oystehr,
  notice: PaymentNotice,
  refunds: PaymentRefundDTO[],
  removeIds?: string[],
  recordChange?: PaymentNoticeChangeRecorder,
  attempts = 3
): Promise<void> => {
  let current = notice;
  let pending = refunds;
  const removed = new Set(removeIds ?? []);
  for (let attempt = 1; ; attempt++) {
    try {
      await applyRefundsToPaymentNotice(oystehr, current, pending, removeIds, recordChange);
      return;
    } catch (error) {
      if (attempt >= attempts || !current.id) throw error;
      current = await oystehr.fhir.get<PaymentNotice>({ resourceType: 'PaymentNotice', id: current.id });
      // union refunds another writer stamped meanwhile, preferring our fresher Stripe data on id match
      const pendingIds = new Set(pending.map((refund) => refund.stripeRefundId));
      const newcomers = (parsePaymentRefundsFromNotice(current) ?? []).filter(
        (refund) => !pendingIds.has(refund.stripeRefundId) && !removed.has(refund.stripeRefundId)
      );
      pending = [...pending, ...newcomers];
    }
  }
};

interface EnsureStripeCustomerIdParams {
  guarantorResource: Patient | RelatedPerson | undefined;
  account: Account;
  patientId: string;
  stripeClient: Stripe;
  stripeAccount?: string;
}

export const ensureStripeCustomerId = async (
  params: EnsureStripeCustomerIdParams,
  oystehrClient: Oystehr
): Promise<{
  updatedAccount: Account;
  customerId: string;
  createdWithoutEmail: boolean;
}> => {
  const { guarantorResource: guarantor, account, patientId, stripeClient, stripeAccount } = params;
  if (!account.id) {
    throw new Error('Account ID is not defined');
  }

  let customerId = account ? getStripeCustomerIdFromAccount(account, stripeAccount) : undefined;

  let updatedAccount = account;
  let createdWithoutEmail = false;
  if (customerId === undefined) {
    const email = guarantor ? getEmailForIndividual(guarantor) : undefined;
    createdWithoutEmail = !email;
    const name = guarantor ? getFullName(guarantor) : undefined;
    let customer: Stripe.Customer;
    try {
      customer = await stripeClient.customers.create(
        {
          email,
          name,
          metadata: {
            [STRIPE_METADATA_KEYS.patientId]: patientId,
          },
        },
        { stripeAccount }
      );
    } catch (stripeError: any) {
      if (stripeError?.type === 'StripeInvalidRequestError' && stripeError?.param === 'email') {
        console.warn(`Stripe rejected email for patient ${patientId}, creating customer without email`);
        customer = await stripeClient.customers.create(
          {
            name,
            metadata: {
              [STRIPE_METADATA_KEYS.patientId]: patientId,
            },
          },
          { stripeAccount }
        );
        createdWithoutEmail = true;
      } else {
        throw stripeError;
      }
    }
    const op = 'add';
    let value: Identifier | Identifier[] = makeStripeCustomerId(customer.id, stripeAccount);
    let path = '/identifier/-';
    if (account.identifier === undefined) {
      value = [value];
      path = '/identifier';
    }
    updatedAccount = await oystehrClient.fhir.patch<Account>({
      id: account.id,
      resourceType: 'Account',
      operations: [
        {
          op,
          path,
          value,
        },
      ],
    });
    customerId = customer.id;
  }
  return { updatedAccount, customerId, createdWithoutEmail };
};

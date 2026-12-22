import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Invoice, Location, Organization, Practitioner, ProvenanceAgent, Reference } from 'fhir/r4b';
import { DateTime } from 'luxon';
import Stripe from 'stripe';
import {
  BILLING_INVOICE_IDEMPOTENCY_KEY_SYSTEM,
  buildBillingInvoice,
  getBillingInvoiceClaims,
  getBillingInvoiceDueDate,
  getBillingInvoiceIdempotencyKey,
  getInvoiceNumber,
  getStripeInvoiceLink,
  INVOICE_NUMBER_IDENTIFIER_SYSTEM,
  invoiceStatusFromStripe,
  withHostedInvoiceUrl,
  withStripeInvoiceLink,
} from 'utils/lib/fhir/billing-invoice';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import { fillInvoiceTemplate, parseInvoiceConfigFromQR } from 'utils/lib/helpers/rcm/invoice-config';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import {
  CREATE_GENERATE_STATEMENT_TASK_ZAMBDA_KEY,
  PREPARE_BILLING_INVOICE_ZAMBDA_KEY,
  PrepareBillingInvoiceResponse,
  SEND_BILLING_INVOICE_SMS_ZAMBDA_KEY,
} from 'utils/lib/types/api/invoicing.types';
import { BILLING_INVOICE_LIMITS } from 'utils/lib/types/data/billing/billing.constants';
import { CreateBillingInvoiceResponse } from 'utils/lib/types/data/billing/billing.types';
import { getClaimStatusValues } from 'utils/lib/types/data/billing/claim-status';
import {
  BILLING_INVOICE_CONFLICT_ERROR,
  FHIR_RESOURCE_NOT_FOUND,
  INVALID_INPUT_ERROR,
  RESOURCE_INCOMPLETE_FOR_OPERATION_ERROR,
} from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { formatCurrencyFromCents } from 'utils/lib/utils/convert';
import { formatDateConfigurable } from 'utils/lib/utils/dateUtils';
import { getOrCreateInvoicingConfig } from '../../rcm/invoice-config/helpers';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { sendErrors } from '../../shared/errors';
import { wrapHandler } from '../../shared/sentry';
import { getStripeClient, STRIPE_METADATA_KEYS, stripeEncounterMetadata } from '../../shared/stripeIntegration';
import { ZambdaInput } from '../../shared/types/common';
import { INVOICE_ISSUER_CLAIM_INCLUDES, resolveClaimInvoiceIssuer } from '../invoice-issuer';
import { issueInvoiceNumber } from '../invoice-number';
import { produceBillingInvoiceIssuedOutreach } from '../invoice-outreach';
import { createInvoiceUnlessClaimsHaveOne, getInvoiceableEncounterId, getServiceFacilityId } from '../invoices';
import { applyClaimStatusField, resolveClaimActor } from '../provenance';
import { createBillingClient } from '../shared';
import { CreateBillingInvoiceParams, validateRequestParameters } from './validateRequestParameters';

const ZAMBDA_NAME = 'create-billing-invoice';

const CLAIM_ALREADY_INVOICED = 'This claim already has an invoice.';

let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const response = await performEffect(oystehr, getStripeClient(params.secrets), params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface CreateBillingInvoiceInput {
  agent: ProvenanceAgent;
  claim: Claim;
  resources: (Claim | Location | Organization | Practitioner)[];
}

export async function complexValidation(
  oystehr: Oystehr,
  params: CreateBillingInvoiceParams,
  authorizationHeader: string | undefined
): Promise<CreateBillingInvoiceInput> {
  const [agentResult, claimResourcesResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    oystehr.fhir
      .search<Claim | Location | Organization | Practitioner>({
        resourceType: 'Claim',
        params: [{ name: '_id', value: params.claimId }, ...INVOICE_ISSUER_CLAIM_INCLUDES],
      })
      .then((bundle) => {
        const resources = bundle.unbundle();
        const claim = resources.find((resource): resource is Claim => resource.resourceType === 'Claim');
        if (!claim) throw FHIR_RESOURCE_NOT_FOUND('Claim');
        return { claim, resources };
      }),
  ]);
  return { agent: settledValueOrThrow(agentResult), ...settledValueOrThrow(claimResourcesResult) };
}

export async function performEffect(
  oystehr: Oystehr,
  stripe: Stripe,
  params: CreateBillingInvoiceParams,
  { agent, claim, resources }: CreateBillingInvoiceInput
): Promise<CreateBillingInvoiceResponse> {
  const env = getSecret(SecretsKeys.ENVIRONMENT, params.secrets);
  const encounterId = getInvoiceableEncounterId(claim);
  const { questionnaireResponse } = await getOrCreateInvoicingConfig(oystehr);
  const config = parseInvoiceConfigFromQR(questionnaireResponse);
  const issuer = resolveClaimInvoiceIssuer(claim, resources, config.invoiceIssuerSource);

  // Check EHR ownership and the Stripe customer before creating a billing invoice.
  const visit = chooseJson<PrepareBillingInvoiceResponse>(
    await oystehr.zambda.execute({ id: PREPARE_BILLING_INVOICE_ZAMBDA_KEY, encounterId })
  );

  // Checked before the draft, so a memo that is too long saves no invoice and uses no invoice number.
  const memo = fillInvoiceTemplate(params.memo, {
    ...visit.placeholders,
    amountCents: params.amountCents,
    dueDate: params.dueDate,
  });
  if (memo.length > BILLING_INVOICE_LIMITS.memoLength) {
    throw INVALID_INPUT_ERROR(
      `Invoice memo can't be longer than ${BILLING_INVOICE_LIMITS.memoLength} characters. ` +
        `It is ${memo.length} with placeholders filled in.`
    );
  }

  let invoice = await findOrCreateDraft(oystehr, stripe, claim, params, issuer.organization);
  // Only the request that sends the invoice knows whether its SMS went out.
  let smsSent: boolean | undefined;
  if (invoice.status === 'draft') {
    // Number the saved draft so retries reuse its number.
    if (!getInvoiceNumber(invoice)) {
      invoice = await updateInvoice(oystehr, {
        ...invoice,
        identifier: [
          ...(invoice.identifier ?? []),
          { system: INVOICE_NUMBER_IDENTIFIER_SYSTEM, value: await issueInvoiceNumber(oystehr) },
        ],
      });
    }
    ({ invoice, smsSent } = await sendDraft(oystehr, stripe, invoice, { encounterId, visit, memo, params }));
  }

  // Outside the draft step so a retry of a sent invoice schedules outreach an earlier attempt missed.
  if (invoice.status === 'issued') {
    try {
      await produceBillingInvoiceIssuedOutreach(oystehr, invoice);
    } catch (error) {
      // The patient already has the invoice, so the send must not be reported as failed.
      console.error(`Failed to schedule outreach for Invoice/${invoice.id}:`, error);
      await sendErrors(error, env, { invoiceId: invoice.id! });
    }
  }

  // Outside the draft step for the same reason; payment can land before a retry, so a paid invoice counts.
  if (invoice.status === 'issued' || invoice.status === 'balanced') {
    try {
      await oystehr.zambda.execute({
        id: CREATE_GENERATE_STATEMENT_TASK_ZAMBDA_KEY,
        encounterId,
        billingAppInvoice: true,
        invoiceId: invoice.id,
      });
    } catch (error) {
      console.error(`Failed to request the statement for Invoice/${invoice.id}:`, error);
      await sendErrors(error, env, { invoiceId: invoice.id! });
    }
  }

  if (getClaimStatusValues(claim).patientArStatus === 'ready-to-invoice') {
    await applyClaimStatusField(oystehr, claim, 'patientArStatus', 'invoiced', agent);
  }

  return {
    invoiceId: invoice.id!,
    stripeInvoiceId: getStripeInvoiceLink(invoice)!.stripeInvoiceId,
    smsSent,
  };
}

async function findOrCreateDraft(
  oystehr: Oystehr,
  stripe: Stripe,
  claim: Claim,
  params: CreateBillingInvoiceParams,
  issuer: Reference
): Promise<Invoice> {
  const invoice = await createDraftUnlessClaimHasInvoice(oystehr, claim, params, issuer);
  if (getBillingInvoiceIdempotencyKey(invoice) !== params.idempotencyKey) {
    // The invoice was started by another request.
    if (invoice.status !== 'draft') throw BILLING_INVOICE_CONFLICT_ERROR(CLAIM_ALREADY_INVOICED);
    if (await discardUnsentDraft(oystehr, stripe, invoice)) {
      const replacement = await createDraftUnlessClaimHasInvoice(oystehr, claim, params, issuer);
      if (getBillingInvoiceIdempotencyKey(replacement) !== params.idempotencyKey) {
        throw BILLING_INVOICE_CONFLICT_ERROR(CLAIM_ALREADY_INVOICED);
      }
      return replacement;
    }
    // Stripe already finalized it, so it can only be finished as it is.
  }

  // A resumed invoice keeps its own values, so they must match what this request asked for.
  const amountCents = getBillingInvoiceClaims(invoice)[0]?.amountCents;
  const dueDate = getBillingInvoiceDueDate(invoice);
  if (amountCents !== params.amountCents || dueDate !== params.dueDate) {
    throw BILLING_INVOICE_CONFLICT_ERROR(
      `This claim already has an invoice for ${formatCurrencyFromCents(amountCents)} due ` +
        `${formatDateConfigurable({ isoDate: dueDate })}. Retry with that amount and due date.`
    );
  }
  return invoice;
}

// Returns the claim's invoice when it has one that isn't cancelled or entered in error.
async function createDraftUnlessClaimHasInvoice(
  oystehr: Oystehr,
  claim: Claim,
  params: CreateBillingInvoiceParams,
  issuer: Reference
): Promise<Invoice> {
  if (!claim.patient) throw RESOURCE_INCOMPLETE_FOR_OPERATION_ERROR('Claim has no patient');
  const draft = buildBillingInvoice({
    status: 'draft',
    date: DateTime.now().toUTC().toISO()!,
    dueDate: params.dueDate,
    issuer,
    recipient: claim.patient,
    subject: claim.patient,
    claims: [{ claimId: claim.id!, amountCents: params.amountCents }],
    facilityId: await getServiceFacilityId(oystehr, claim),
  });
  draft.identifier = [{ system: BILLING_INVOICE_IDEMPOTENCY_KEY_SYSTEM, value: params.idempotencyKey }];
  return createInvoiceUnlessClaimsHaveOne(oystehr, draft);
}

// A draft whose Stripe invoice was never finalized never reached the patient, so it can be replaced.
async function discardUnsentDraft(oystehr: Oystehr, stripe: Stripe, invoice: Invoice): Promise<boolean> {
  const link = getStripeInvoiceLink(invoice);
  if (link) {
    const options = { stripeAccount: link.stripeAccount };
    const stripeInvoice = await stripe.invoices.retrieve(link.stripeInvoiceId, undefined, options);
    if (stripeInvoice.status !== 'draft') return false;
    await stripe.invoices.del(link.stripeInvoiceId, undefined, options);
  }
  await updateInvoice(oystehr, { ...invoice, status: 'entered-in-error' });
  return true;
}

// Every step checks what an earlier attempt already did, so a retry picks up where it stopped.
async function sendDraft(
  oystehr: Oystehr,
  stripe: Stripe,
  draft: Invoice,
  context: {
    encounterId: string;
    visit: PrepareBillingInvoiceResponse;
    memo: string;
    params: CreateBillingInvoiceParams;
  }
): Promise<{ invoice: Invoice; smsSent?: boolean }> {
  const { encounterId, visit, memo, params } = context;
  const amountCents = getBillingInvoiceClaims(draft)[0].amountCents;
  const dueDate = getBillingInvoiceDueDate(draft)!;
  const placeholders = { ...visit.placeholders, amountCents, dueDate };

  let invoice = draft;
  let stripeInvoice: Stripe.Invoice;
  const link = getStripeInvoiceLink(invoice);
  const options = { stripeAccount: link ? link.stripeAccount : visit.stripeAccount };
  if (link) {
    stripeInvoice = await stripe.invoices.retrieve(link.stripeInvoiceId, undefined, options);
  } else {
    stripeInvoice = await stripe.invoices.create(
      {
        customer: visit.stripeCustomerId,
        collection_method: 'send_invoice',
        description: memo,
        metadata: {
          ...stripeEncounterMetadata({ encounterId, patientId: visit.patientId }),
          [STRIPE_METADATA_KEYS.invoiceId]: invoice.id!,
        },
        currency: 'USD',
        due_date: DateTime.fromISO(dueDate, { zone: visit.timezone }).toUnixInteger(),
        pending_invoice_items_behavior: 'exclude',
        auto_advance: false,
      },
      // Keyed by the FHIR invoice so a retry gets the same Stripe invoice back.
      { ...options, idempotencyKey: `billing-invoice-${invoice.id}` }
    );
    invoice = await updateInvoice(
      oystehr,
      withStripeInvoiceLink(invoice, { stripeInvoiceId: stripeInvoice.id, stripeAccount: options.stripeAccount })
    );
  }

  if (stripeInvoice.status === 'draft') {
    if (stripeInvoice.lines.data.length === 0) {
      await stripe.invoiceItems.create(
        {
          customer: visit.stripeCustomerId,
          amount: amountCents,
          currency: 'usd',
          description: memo,
          invoice: stripeInvoice.id,
        },
        { ...options, idempotencyKey: `billing-invoice-item-${invoice.id}` }
      );
    }
    stripeInvoice = await stripe.invoices.finalizeInvoice(stripeInvoice.id, undefined, options);
  }
  if (stripeInvoice.status === 'open') {
    // Keyed by the FHIR invoice so overlapping or repeated attempts send one email. Stripe keeps the
    // first result for 24 hours and rejects a second send while the first is still running.
    stripeInvoice = await stripe.invoices.sendInvoice(stripeInvoice.id, undefined, {
      ...options,
      idempotencyKey: `billing-invoice-send-${invoice.id}`,
    });
  }
  if (stripeInvoice.status !== 'open' && stripeInvoice.status !== 'paid') {
    throw new Error(`Stripe invoice ${stripeInvoice.id} is ${stripeInvoice.status}, expected open`);
  }

  // Save the status before SMS so retries do not resend either message. Outreach is counted from
  // the issue date, so the date is set here, once, when the invoice stops being a draft.
  const hostedUrl = stripeInvoice.hosted_invoice_url;
  invoice = await updateInvoice(oystehr, {
    ...(hostedUrl ? withHostedInvoiceUrl(invoice, hostedUrl) : invoice),
    status: invoiceStatusFromStripe(stripeInvoice.status),
    date: DateTime.now().toUTC().toISO()!,
  });
  if (stripeInvoice.status === 'paid') return { invoice };

  try {
    const smsMessage = fillInvoiceTemplate(params.smsMessage, {
      ...placeholders,
      invoiceLink: stripeInvoice.hosted_invoice_url ?? undefined,
    });
    await oystehr.zambda.execute({ id: SEND_BILLING_INVOICE_SMS_ZAMBDA_KEY, encounterId, message: smsMessage });
    return { invoice, smsSent: true };
  } catch (error) {
    console.warn('Invoice emailed but SMS request failed', { invoiceId: invoice.id, error });
    return { invoice, smsSent: false };
  }
}

// Versioned, so a request working on an invoice another request has replaced stops here.
const updateInvoice = (oystehr: Oystehr, invoice: Invoice): Promise<Invoice> =>
  oystehr.fhir.update<Invoice>(invoice, { optimisticLockingVersionId: invoice.meta?.versionId });

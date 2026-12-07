import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Organization, Practitioner, ProvenanceAgent } from 'fhir/r4b';
import { setNpi } from 'utils/lib/fhir/helpers';
import { DEFAULT_BILLING_PROVIDER_EXTENSION_URL } from 'utils/lib/types/data/billing/billing.constants';
import { UpdateBillingProviderInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BILLING_PROVIDER_NO_DISABLE_DEFAULT, BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { commitClaimResourceChange, resolveClaimActor } from '../provenance';
import {
  buildAddress,
  createBillingClient,
  fetchById,
  getAllBillingProviders,
  isDefaultBillingProvider,
  isWorkingCopy,
  LICENSE_TAG,
  PROVIDER_ROLE_BILLING,
  PROVIDER_ROLE_RENDERING,
  PROVIDER_ROLE_TAG,
  setStateLicense,
  setStripeAccountId,
  setTaxId,
  setTaxonomy,
} from '../shared';

type UpdateBillingProviderParams = ValidatedZambdaInput<typeof UpdateBillingProviderInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'update-billing-provider';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(UpdateBillingProviderInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const agent = await complexValidation(oystehr, params, input.headers?.Authorization);

  const response = await performEffect(oystehr, params, agent);
  return { statusCode: 200, body: JSON.stringify(response) };
});

// A claim-scoped edit (the claim screen editing a provider working copy) is recorded in that
// claim's history, so it needs the acting user; master-screen edits carry no claim context and
// keep working without a resolvable caller.
async function complexValidation(
  oystehr: Oystehr,
  params: UpdateBillingProviderParams,
  authorizationHeader: string | undefined
): Promise<ProvenanceAgent | undefined> {
  if (!params.claimId) return undefined;
  return resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets);
}

export async function performEffect(
  oystehr: Oystehr,
  params: UpdateBillingProviderParams,
  agent?: ProvenanceAgent
): Promise<{ id: string }> {
  // CW TODO: copying a provider to a claim's working copy should not carry over default
  let defaultChanging = false;
  let res: { id: string };
  if (params.kind === 'individual') {
    // Update practitioner, addressing default BP behavior
    const provider = await fetchById<Practitioner>(oystehr, 'Practitioner', params.providerId);
    if (params.isDefaultBillingProvider === false && isDefaultBillingProvider(provider)) {
      throw BILLING_PROVIDER_NO_DISABLE_DEFAULT;
    }
    if (params.isDefaultBillingProvider === true && isWorkingCopy(provider)) {
      throw BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT;
    }
    if (params.isDefaultBillingProvider === true && !isDefaultBillingProvider(provider)) {
      defaultChanging = true;
    }
    const before = structuredClone(provider);
    provider.name = [{ family: params.lastName, given: [params.firstName] }];
    applyIdentifiersAndAddress(provider, params);
    applyTags(provider, params.roles, params.license?.type);
    setStateLicense(provider, params.license);
    applyIsDefault(provider, params.isDefaultBillingProvider);
    res = await save(oystehr, params, provider, before, agent);
  } else {
    // Update organization, addressing default BP behavior
    const provider = await fetchById<Organization>(oystehr, 'Organization', params.providerId);
    if (params.isDefaultBillingProvider === false && isDefaultBillingProvider(provider)) {
      throw BILLING_PROVIDER_NO_DISABLE_DEFAULT;
    }
    if (params.isDefaultBillingProvider === true && isWorkingCopy(provider)) {
      throw BILLING_PROVIDER_NO_WORKING_COPY_DEFAULT;
    }
    if (params.isDefaultBillingProvider === true && !isDefaultBillingProvider(provider)) {
      defaultChanging = true;
    }
    const before = structuredClone(provider);
    provider.name = params.name;
    applyIdentifiersAndAddress(provider, params);
    applyTags(provider, params.roles, undefined);
    applyIsDefault(provider, params.isDefaultBillingProvider);
    res = await save(oystehr, params, provider, before, agent);
  }
  if (defaultChanging) {
    // Update all other BPs listed as default to non-default
    const billingProviders = await getAllBillingProviders(oystehr);
    const otherDefaultBillingProviders = billingProviders.filter(
      (bp) => bp.id !== res.id && isDefaultBillingProvider(bp)
    );
    if (otherDefaultBillingProviders.length) {
      await oystehr.fhir.transaction<Organization | Practitioner>({
        requests: otherDefaultBillingProviders.map((bp) => ({
          url: `/${bp.resourceType}/${bp.id}`,
          method: 'PATCH',
          operations: [
            {
              op: 'replace',
              path: '/extension',
              value: bp.extension
                ? bp.extension.filter((ext) => ext.url !== DEFAULT_BILLING_PROVIDER_EXTENSION_URL)
                : undefined,
            },
          ],
        })),
      });
    }
  }
  return res;
}

// Claim-scoped edits write the update and its claim-history Provenance in one transaction;
// master-screen edits stay a plain update.
async function save(
  oystehr: Oystehr,
  params: UpdateBillingProviderParams,
  provider: Practitioner | Organization,
  before: Practitioner | Organization,
  agent: ProvenanceAgent | undefined
): Promise<{ id: string }> {
  if (params.claimId && agent) {
    await commitClaimResourceChange(oystehr, {
      resource: provider,
      before,
      agent,
      claimReference: `Claim/${params.claimId}`,
    });
    return { id: params.providerId };
  }
  const updated = await oystehr.fhir.update(provider);
  return { id: updated.id! };
}

// Roles and license type are meta tags; replace those two systems, preserve everything else.
function applyTags(
  resource: Practitioner | Organization,
  roles: ('billing' | 'rendering')[],
  licenseType: string | undefined
): void {
  const tag = (resource.meta?.tag ?? []).filter((t) => t.system !== PROVIDER_ROLE_TAG && t.system !== LICENSE_TAG);
  tag.push(
    ...roles.map((role) => ({
      system: PROVIDER_ROLE_TAG,
      code: role === 'rendering' ? PROVIDER_ROLE_RENDERING : PROVIDER_ROLE_BILLING,
    }))
  );
  if (licenseType) tag.push({ system: LICENSE_TAG, code: licenseType });
  resource.meta = { ...resource.meta, tag };
}

function applyIdentifiersAndAddress(
  resource: Practitioner | Organization,
  params: {
    npi?: string;
    taxonomyCode?: string;
    taxId?: string;
    stripeAccountId?: string;
    address?: { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string };
  }
): void {
  setNpi(resource, params.npi ?? '');
  setTaxId(resource, params.taxId ?? '');
  setTaxonomy(resource, params.taxonomyCode ?? '');
  setStripeAccountId(resource, params.stripeAccountId ?? '');

  if (params.address) resource.address = [buildAddress(params.address)];
  else delete resource.address;
}

function applyIsDefault(resource: Practitioner | Organization, isDefaultBillingProvider: boolean): void {
  const ext = (resource.extension ?? []).filter((e) => e.url !== DEFAULT_BILLING_PROVIDER_EXTENSION_URL);
  if (isDefaultBillingProvider) {
    ext.push({
      url: DEFAULT_BILLING_PROVIDER_EXTENSION_URL,
      valueBoolean: true,
    });
  }
  resource.extension = ext;
}

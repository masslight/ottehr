import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Basic, Claim, FhirResource, PaymentReconciliation, ProvenanceAgent } from 'fhir/r4b';
import { versionLockedPatches } from 'utils/lib/fhir/helpers';
import { CLAIM_TAG_SYSTEM, ERA_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { SaveBillingTagInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { collidingSystemManagedTagName } from 'utils/lib/types/data/billing/system-tags';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { fetchAllPages } from '../../shared/fhir';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { eraMetaTagsPatchRequest } from '../era-write';
import { claimMetaTagsWithProvenanceRequests, resolveClaimActor } from '../provenance';
import { createBillingClient, fetchById, isSystemTag, TAG_CODE_SYSTEM, TAG_DESCRIPTION_URL } from '../shared';

export type SaveBillingTagParams = ValidatedZambdaInput<typeof SaveBillingTagInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'save-billing-tag';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(SaveBillingTagInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const existing = await complexValidation(oystehr, params);
  const response = await performEffect(
    oystehr,
    {
      ...params,
      authorizationHeader: input.headers?.Authorization,
    },
    existing
  );
  return { statusCode: 200, body: JSON.stringify(response) };
});

// System-managed tag names are reserved (case-insensitively, so a "hold" can't masquerade as
// Hold): a tag can neither be created with one nor renamed onto one. When updating, additionally
// load the tag being edited and confirm it exists and isn't itself system-managed.
export async function complexValidation(oystehr: Oystehr, params: SaveBillingTagParams): Promise<Basic | undefined> {
  const collision = collidingSystemManagedTagName(params.name);
  if (collision) {
    throw INVALID_INPUT_ERROR(`"${collision}" is a system-managed tag name — pick a different name`);
  }
  if (!params.tagId) return undefined;
  const tag = await fetchById<Basic>(oystehr, 'Basic', params.tagId);
  if (isSystemTag(tag)) {
    throw INVALID_INPUT_ERROR('Cannot edit system-level tags');
  }
  return tag;
}

export async function performEffect(
  oystehr: Oystehr,
  params: SaveBillingTagParams & { authorizationHeader: string | undefined },
  existing: Basic | undefined
): Promise<{ id: string | undefined }> {
  if (existing) {
    const oldName = existing.code?.text ?? '';
    // a rename goes in the history of every claim it retags; resolved before anything is written
    const agent =
      oldName && oldName !== params.name
        ? await resolveClaimActor('caller', oystehr, params.authorizationHeader, params.secrets)
        : undefined;
    const otherExts = (existing.extension ?? []).filter((e) => e.url !== TAG_DESCRIPTION_URL);
    const updatedExts = params.description
      ? [...otherExts, { url: TAG_DESCRIPTION_URL, valueString: params.description }]
      : otherExts;

    await oystehr.fhir.patch({
      resourceType: 'Basic',
      id: existing.id!,
      operations: [
        { op: 'add', path: '/code/text', value: params.name },
        { op: 'add', path: '/extension', value: updatedExts },
      ],
    });

    // When the name changed, rewrite meta.tag on all claims and ERAs that reference the old name
    if (agent) {
      const failedClaimIds = await rewriteClaimTags(oystehr, oldName, params.name, agent);
      const failedEraIds = await rewriteEraTags(oystehr, oldName, params.name);
      const failures = [
        ...(failedClaimIds.length
          ? [`${failedClaimIds.length} claim(s) failed to update: ${failedClaimIds.slice(0, 10).join(', ')}`]
          : []),
        ...(failedEraIds.length
          ? [`${failedEraIds.length} ERA(s) failed to update: ${failedEraIds.slice(0, 10).join(', ')}`]
          : []),
      ];
      if (failures.length) throw INVALID_INPUT_ERROR(`Tag renamed but ${failures.join('; ')}`);
    }

    return { id: existing.id };
  }

  const tag: Basic = {
    resourceType: 'Basic',
    code: { text: params.name, coding: [{ system: TAG_CODE_SYSTEM, code: 'tag' }] },
    extension: params.description ? [{ url: TAG_DESCRIPTION_URL, valueString: params.description }] : undefined,
  };
  const created = await oystehr.fhir.create<Basic>(tag);
  return { id: created.id };
}

// Fetch all claims with the old tag, then rewrite each one's meta.tag with its history entry. Each
// claim commits on its own, so one that fails is reported without undoing the others.
async function rewriteClaimTags(
  oystehr: Oystehr,
  oldName: string,
  newName: string,
  agent: ProvenanceAgent
): Promise<string[]> {
  const allClaims = await fetchAllTaggedClaims(oystehr, oldName);
  const failedIds: string[] = [];
  const BATCH_SIZE = 25;

  for (let i = 0; i < allClaims.length; i += BATCH_SIZE) {
    const chunk = allClaims.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      chunk.map((claim) => {
        const updatedTags = (claim.meta?.tag ?? []).map((t) =>
          t.system === CLAIM_TAG_SYSTEM && t.code === oldName ? { ...t, code: newName } : t
        );
        // locked to the claim as fetched, so a status or tag change since then fails this claim
        return oystehr.fhir.transaction<FhirResource>({
          requests: versionLockedPatches({
            requests: claimMetaTagsWithProvenanceRequests(claim, updatedTags, 'tagChange', agent),
            resource: claim,
          }),
        });
      })
    );
    results.forEach((result, j) => {
      if (result.status === 'rejected') failedIds.push(chunk[j].id ?? 'unknown');
    });
  }
  return failedIds;
}

async function fetchAllTaggedClaims(oystehr: Oystehr, tagName: string): Promise<Claim[]> {
  const allClaims: Claim[] = [];

  await fetchAllPages(async (offset, count) => {
    const bundle = await oystehr.fhir.search<Claim>({
      resourceType: 'Claim',
      params: [
        { name: '_tag', value: `${CLAIM_TAG_SYSTEM}|${tagName}` },
        { name: '_count', value: String(count) },
        { name: '_offset', value: String(offset) },
      ],
    });
    allClaims.push(...bundle.unbundle());
    return bundle;
  }, 100);

  return allClaims;
}

// The ERA counterpart of rewriteClaimTags. ERAs keep no tag history, so each is just patched,
// locked to the version fetched.
async function rewriteEraTags(oystehr: Oystehr, oldName: string, newName: string): Promise<string[]> {
  const eras: PaymentReconciliation[] = [];
  await fetchAllPages(async (offset, count) => {
    const bundle = await oystehr.fhir.search<PaymentReconciliation>({
      resourceType: 'PaymentReconciliation',
      params: [
        { name: '_tag', value: `${ERA_TAG_SYSTEM}|${oldName}` },
        { name: '_count', value: String(count) },
        { name: '_offset', value: String(offset) },
      ],
    });
    eras.push(...bundle.unbundle());
    return bundle;
  }, 100);

  const failedIds: string[] = [];
  const BATCH_SIZE = 25;
  for (let i = 0; i < eras.length; i += BATCH_SIZE) {
    const chunk = eras.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      chunk.map((era) => {
        const updatedTags = (era.meta?.tag ?? []).map((t) =>
          t.system === ERA_TAG_SYSTEM && t.code === oldName ? { ...t, code: newName } : t
        );
        return oystehr.fhir.transaction<FhirResource>({ requests: [eraMetaTagsPatchRequest(era, updatedTags)] });
      })
    );
    results.forEach((result, j) => {
      if (result.status === 'rejected') failedIds.push(chunk[j].id ?? 'unknown');
    });
  }
  return failedIds;
}

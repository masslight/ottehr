import Oystehr, { User } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Patient, RelatedPerson } from 'fhir/r4b';
import { decodeJwt } from 'jose';
import { getPatientsForUser } from 'utils/lib/auth/user-auth.helper';
import { TEST_USER_ID, userMe } from 'utils/lib/auth/user-me.helper';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { ADMIN_TIER_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { getAuth0Token } from './getAuth0Token';
import { createClinicalOystehrClient } from './helpers';
import { executionRoleToken } from './invocation-token';
import { ZambdaInput } from './types/common';

/**
 * Authorization gate for role-restricted endpoints. Resolves the caller from a
 * Bearer `Authorization` header and returns true iff they hold at least one of
 * `allowedRoles`. Fails closed: a missing/blank header or any userMe failure
 * yields false, never a throw. This is the generalized form of
 * callerCanEditPaymentFields (which now delegates here).
 */
export async function callerHasRole(
  authorizationHeader: string | undefined,
  secrets: Secrets | null,
  allowedRoles: ReadonlyArray<string>
): Promise<boolean> {
  if (!authorizationHeader) return false;
  const token = authorizationHeader.replace(/^Bearer\s+/i, '');
  if (!token) return false;
  try {
    const caller = await userMe(token, secrets);
    const callerRoles = (caller.roles ?? []).map((role) => role.name);
    return callerRoles.some((role) => allowedRoles.includes(role));
  } catch (err) {
    console.error('Failed to resolve caller from Authorization header:', err);
    return false;
  }
}
/** The caller's bearer token; a missing or blank Authorization header is NOT_AUTHORIZED (401). */
export function getUserToken(input: Pick<ZambdaInput, 'headers'>): string {
  const authorization = input.headers?.Authorization ?? input.headers?.authorization;
  if (typeof authorization !== 'string') {
    throw NOT_AUTHORIZED;
  }
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw NOT_AUTHORIZED;
  }
  return token;
}

export async function getUser(token: string, secrets: Secrets | null): Promise<User> {
  let user: User;

  try {
    user = await userMe(token, secrets);
  } catch (error: any) {
    console.log('error getting user from token', error?.message || error);
    // 401/403 from user.me() is a client auth problem (revoked session / policy deny),
    // not an internal error — surface as a handled APIError instead of a 500.
    if (error instanceof Oystehr.OystehrSdkError && isOystehrAuthErrorCode(error.code)) {
      throw NOT_AUTHORIZED;
    }
    throw error;
  }

  return user;
}

export interface M2MCaller {
  id: string;
  isValid: () => Promise<boolean>;
}

export interface Caller {
  user?: User;
  m2m?: M2MCaller;
}

/**
 * The M2M caller is read from the token without verifying it, which is only safe in http_auth zambdas,
 * where Oystehr verifies the token before invoking the handler. In an http_open zambda, check
 * `m2m.isValid()` before trusting it.
 */
export async function getCaller(token: string | undefined, secrets: Secrets | null): Promise<Caller> {
  if (!token) {
    return {};
  }

  const m2mClientId = isM2MClient(token) ? getM2MClientId(token) : undefined;

  if (m2mClientId) {
    return { m2m: { id: m2mClientId, isValid: () => isValidM2MToken(token, m2mClientId, secrets) } };
  }

  return { user: await getUser(token, secrets) };
}

async function isValidM2MToken(token: string, clientId: string, secrets: Secrets | null): Promise<boolean> {
  const oystehr = createClinicalOystehrClient(token, secrets, {
    projectId: getSecret(SecretsKeys.PROJECT_ID, secrets),
  });

  try {
    const m2m = await oystehr.m2m.me();

    return m2m.clientId === clientId;
  } catch (error) {
    if (error instanceof Oystehr.OystehrSdkError && isOystehrAuthErrorCode(error.code)) {
      return false;
    }

    throw error;
  }
}

export const isOystehrAuthErrorCode = (code: unknown): boolean => /^40[13]\d?$/.test(String(code));

export const userHasRole = (user: User, allowedRoles: RoleType[]): boolean =>
  user.roles?.some((role) => allowedRoles.some((allowed) => role.name === allowed)) ?? false;

export const requireUserWithRole = async (
  userToken: string,
  secrets: Secrets | null,
  allowedRoles: RoleType[]
): Promise<User> => {
  const user = await getUser(userToken, secrets);
  if (!user || !userHasRole(user, allowedRoles)) throw NOT_AUTHORIZED;
  return user;
};

export const requireAdminUser = async (userToken: string, secrets: Secrets | null): Promise<void> => {
  await requireUserWithRole(userToken, secrets, [RoleType.Administrator]);
};

/**
 * Requires one of the roles the administration area is offered to.
 *
 * Distinct from `requireAdminUser`, which is Administrator alone: the admin navigation admits managers and
 * customer support too, so gating those endpoints on Administrator would refuse users the UI invites in.
 */
export const requireAdminTierUser = async (userToken: string, secrets: Secrets | null): Promise<void> => {
  await requireUserWithRole(userToken, secrets, ADMIN_TIER_ROLES);
};

/**
 * Roles held by the Oystehr user behind the given Practitioner, or `undefined` when no user owns
 * that profile.
 *
 * Roles live in Oystehr, not in FHIR, so answering this takes two calls: `listV2` resolves the
 * Practitioner profile to a user id, and `get` is what actually returns the roles (`UserListItem`
 * from a list does not carry them).
 *
 * The `undefined` case is deliberately distinct from "holds no roles": a Practitioner can be the
 * profile of an M2M client rather than a user — see the M2M-as-user branch in `userMe` — so callers
 * gating on a role must decide for themselves whether an unresolvable profile is a denial. It
 * generally should not be: in production every employee is a user, so `undefined` means the caller
 * asked about something that is not an employee at all.
 */
export const getPractitionerRoles = async (oystehr: Oystehr, practitionerId: string): Promise<string[] | undefined> => {
  const { data } = await oystehr.user.listV2({ profile: `Practitioner/${practitionerId}`, limit: 1 });
  const userId = data[0]?.id;
  if (!userId) {
    return undefined;
  }
  const user = await oystehr.user.get({ id: userId });
  return (user.roles ?? []).map((role) => role.name);
};

export async function getPersonForPatient(patientID: string, oystehr: Oystehr): Promise<RelatedPerson | undefined> {
  const resources = (
    await oystehr.fhir.search<Patient | RelatedPerson>({
      resourceType: 'Patient',
      params: [
        {
          name: 'id',
          value: `Patient/${patientID}`,
        },
        {
          name: '_include',
          value: 'Patient:RelatedPerson',
        },
        {
          name: '_include',
          value: 'Person:RelatedPerson',
        },
      ],
    })
  ).unbundle();

  if (resources.length !== 0) {
    return undefined;
  }
  return resources[0] as RelatedPerson;
}

export type AuthType = 'regular';

// Re-mint the module-cached M2M token when it's within this window of expiry.
// Without this, a warm lambda (or a long-lived local server) keeps returning a
// token past its TTL and every downstream call starts failing with 401/500s.
const M2M_TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

type M2MTokenExpiryStatus = 'fresh' | 'near-expiry' | 'expired';

const getTokenExpiryStatus = (token: string): M2MTokenExpiryStatus => {
  try {
    const { exp } = decodeJwt(token);
    // No exp claim → treat as non-expiring (preserve warm-invocation reuse).
    if (typeof exp !== 'number') return 'fresh';
    const msUntilExpiry = exp * 1000 - Date.now();
    if (msUntilExpiry <= 0) return 'expired';
    if (msUntilExpiry < M2M_TOKEN_EXPIRY_MARGIN_MS) return 'near-expiry';
    return 'fresh';
  } catch {
    // Undecodable cached token — unusable, must be replaced.
    return 'expired';
  }
};

/**
 * The token a zambda makes its own Oystehr calls with, given the one it kept from an earlier invocation.
 *
 * Under an execution role that is always the token this invocation was handed, whatever was kept: a role token is
 * not cached. Otherwise it is the shared M2M client's, minted once and reused until it is close to expiring.
 */
export async function checkOrCreateM2MClientToken(token: string, secrets: Secrets | null): Promise<string> {
  const roleToken = executionRoleToken();
  if (roleToken) return roleToken;

  if (!token) {
    console.log('getting token');
    return await getAuth0Token(secrets);
  }
  const expiryStatus = getTokenExpiryStatus(token);
  if (expiryStatus === 'fresh') {
    return token;
  }
  if (expiryStatus === 'near-expiry') {
    // Proactive refresh: the cached token is still valid for a few more minutes, so a failed
    // re-mint must not fail the request — fall back to the cached token and let a later
    // invocation retry the refresh.
    console.log('cached token near expiry - attempting to get new token');
    try {
      return await getAuth0Token(secrets);
    } catch (error) {
      console.error('failed to refresh near-expiry M2M token, falling back to still-valid cached token', error);
      captureException(error);
      return token;
    }
  }
  // Expired (or undecodable) — the cached token is unusable, so a re-mint failure must propagate.
  console.log('cached token expired - getting new token');
  return await getAuth0Token(secrets);
}

export type ZambdaTokenSource = 'execution-role' | 'shared-m2m';

export interface ZambdaToken {
  token: string;
  source: ZambdaTokenSource;
}

let sharedM2MToken: string;

/**
 * The token a zambda makes its own Oystehr calls with.
 *
 * A zambda with an execution role (`executionRoleId` in zambdas.json) is handed a token limited to that role's
 * access policy on every invocation, so there is nothing to mint or cache. Without one — a zambda that has no
 * role, an environment where the role is not attached yet, the local server — it falls back to the shared M2M
 * client every zambda can still read from its secrets. `source` says which one it was, so a zambda can log it:
 * the fallback is far more privileged, and the two are otherwise indistinguishable from inside the handler.
 */
export async function getZambdaToken(input: Pick<ZambdaInput, 'accessToken' | 'secrets'>): Promise<ZambdaToken> {
  const roleToken = input.accessToken || executionRoleToken();
  if (roleToken) {
    return { token: roleToken, source: 'execution-role' };
  }
  sharedM2MToken = await checkOrCreateM2MClientToken(sharedM2MToken, input.secrets);
  return { token: sharedM2MToken, source: 'shared-m2m' };
}

export const isM2MClient = (token: string): boolean => {
  const decoded = decodeJwt(token);
  return decoded.sub?.endsWith('@clients') || false;
};

export const getM2MClientId = (token: string): string | undefined => {
  const decoded = decodeJwt(token);
  return decoded.sub?.split('@')[0];
};

export const isTestM2MClient = (token: string, secrets: Secrets | null): boolean => {
  const decoded = decodeJwt(token);

  if (!decoded) {
    return false;
  }

  const testM2MClientId = getSecret(SecretsKeys.AUTH0_CLIENT, secrets);
  return testM2MClientId === (decoded as any).sub?.split('@')?.[0];
};

export const isTestUser = (user: User): boolean => {
  return user && user.id === TEST_USER_ID;
};

export const checkIsEHRUser = (user: User | undefined): boolean => {
  return !!user && !user?.name?.startsWith?.('+') && !isTestUser(user);
};

export async function userHasAccessToPatient(user: User, patientID: string, oystehr: Oystehr): Promise<boolean> {
  if (!user) {
    return false;
  }

  // todo: change this to use check user is ehr user utility once branch defining it is merged
  const isEHRUser = checkIsEHRUser(user);
  if (isEHRUser) {
    // for now, if the user is an EHR user, they have access to all patients by default
    return true;
  }
  // Get all of the patients the user has access to,
  // get the ID for each patient,
  // check any of those patients match the patientID parameter,
  // if so return true otherwise return false
  return (await getPatientsForUser(user, oystehr)).some((patientTemp) => patientTemp.id === patientID);
}

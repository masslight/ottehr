import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkOrCreateM2MClientToken, getZambdaToken } from '../../src/shared/auth';
import { getAuth0Token } from '../../src/shared/getAuth0Token';
import { executionRoleToken, withExecutionRoleToken } from '../../src/shared/invocation-token';
import { wrapHandler } from '../../src/shared/sentry';
import { ZambdaInput } from '../../src/shared/types/common';

const SECRETS = {
  AUTH0_ENDPOINT: 'https://auth.test/oauth/token',
  AUTH0_CLIENT: 'shared-client',
  AUTH0_SECRET: 'shared-secret',
  AUTH0_AUDIENCE: 'https://api.test',
  ENVIRONMENT: 'local',
};

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
// A decodable token with no `exp`, which the M2M token cache treats as still fresh.
const jwt = (name: string): string => `${encode({ alg: 'none' })}.${encode({ sub: `${name}@clients` })}.sig`;

describe('the execution role token of an invocation', () => {
  const mintShared = vi.fn(async () => new Response(JSON.stringify({ access_token: jwt('shared') })));

  beforeEach(() => {
    mintShared.mockClear();
    vi.stubGlobal('fetch', mintShared);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'group').mockImplementation(() => undefined);
    vi.spyOn(console, 'groupEnd').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  it('is what getAuth0Token returns under a role, without minting a token', async () => {
    const token = await withExecutionRoleToken('role-token', () => getAuth0Token(SECRETS));

    expect(token).toBe('role-token');
    expect(mintShared).not.toHaveBeenCalled();
  });

  it('is what checkOrCreateM2MClientToken returns under a role, whatever token the zambda kept', async () => {
    const kept = jwt('kept-from-an-earlier-invocation');

    expect(await withExecutionRoleToken('role-token', () => checkOrCreateM2MClientToken(kept, SECRETS))).toBe(
      'role-token'
    );
    expect(await withExecutionRoleToken('role-token', () => checkOrCreateM2MClientToken('', SECRETS))).toBe(
      'role-token'
    );
    expect(mintShared).not.toHaveBeenCalled();
  });

  it('is what getZambdaToken returns under a role, from an input that does not carry it', async () => {
    const token = await withExecutionRoleToken('role-token', () => getZambdaToken({ secrets: SECRETS }));

    expect(token).toEqual({ token: 'role-token', source: 'execution-role' });
  });

  it('leaves a zambda without a role, and code outside an invocation, on the shared M2M client', async () => {
    expect(executionRoleToken()).toBeUndefined();
    expect(await getAuth0Token(SECRETS)).toBe(jwt('shared'));
    expect(await withExecutionRoleToken(undefined, () => getAuth0Token(SECRETS))).toBe(jwt('shared'));
    expect(await withExecutionRoleToken(undefined, () => checkOrCreateM2MClientToken(jwt('kept'), SECRETS))).toBe(
      jwt('kept')
    );
    expect(mintShared).toHaveBeenCalledTimes(2);
  });

  it('does not outlive its invocation', async () => {
    await withExecutionRoleToken('role-token', async () => undefined);

    expect(executionRoleToken()).toBeUndefined();
  });

  it("is each invocation's own when invocations run side by side, as on the local server", async () => {
    const seen: Record<string, string | undefined> = {};
    const invocation = (name: string, accessToken: string | undefined, ms: number): Promise<void> =>
      withExecutionRoleToken(accessToken, async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        seen[name] = executionRoleToken();
      });

    await Promise.all([
      invocation('slow', 'slow-token', 20),
      invocation('fast', 'fast-token', 1),
      invocation('none', undefined, 10),
    ]);

    expect(seen).toEqual({ slow: 'slow-token', fast: 'fast-token', none: undefined });
  });

  describe('through wrapHandler', () => {
    // The way most zambdas get their token: kept in module scope, checked on every invocation.
    let kept = '';
    const handler = wrapHandler('token-test', async (input: ZambdaInput) => {
      kept = await checkOrCreateM2MClientToken(kept, input.secrets);
      return { statusCode: 200, body: kept };
    });
    const invoke = async (accessToken?: string): Promise<string> =>
      (await handler(
        { headers: null, body: null, secrets: SECRETS, accessToken },
        undefined as never,
        () => undefined
      ))!.body;

    beforeEach(() => {
      kept = '';
    });

    it('hands a zambda the token of its own invocation, each time', async () => {
      expect(await invoke('first-role-token')).toBe('first-role-token');
      expect(await invoke('second-role-token')).toBe('second-role-token');
      expect(mintShared).not.toHaveBeenCalled();
    });

    it('falls back to the shared M2M client on an invocation that is handed no token', async () => {
      expect(await invoke()).toBe(jwt('shared'));
      expect(mintShared).toHaveBeenCalledTimes(1);
    });
  });
});

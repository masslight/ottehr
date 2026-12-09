import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAuth0Token } = vi.hoisted(() => ({ getAuth0Token: vi.fn() }));
vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token }));

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
// A decodable token with no `exp`, which the M2M token cache treats as still fresh.
const m2mToken = (name: string): string => `${encode({ alg: 'none' })}.${encode({ sub: `${name}@clients` })}.sig`;

describe('getZambdaToken', () => {
  let getZambdaToken: typeof import('../../src/shared/auth').getZambdaToken;

  beforeEach(async () => {
    // The shared M2M token is cached in module scope, so each test starts from a fresh module.
    vi.resetModules();
    getAuth0Token.mockReset();
    ({ getZambdaToken } = await import('../../src/shared/auth'));
  });

  it('uses the execution role token the Zambda service hands the zambda, without minting one', async () => {
    const token = await getZambdaToken({ accessToken: 'execution-role-token', secrets: null });

    expect(token).toEqual({ token: 'execution-role-token', source: 'execution-role' });
    expect(getAuth0Token).not.toHaveBeenCalled();
  });

  it('falls back to the shared M2M client when no token is handed to it', async () => {
    const shared = m2mToken('zambdas-admin');
    getAuth0Token.mockResolvedValue(shared);
    const secrets = { AUTH0_CLIENT: 'zambdas-admin' };

    const token = await getZambdaToken({ secrets });

    expect(token).toEqual({ token: shared, source: 'shared-m2m' });
    expect(getAuth0Token).toHaveBeenCalledWith(secrets);
  });

  it('mints the shared M2M token once and reuses it on later invocations', async () => {
    getAuth0Token.mockResolvedValue(m2mToken('zambdas-admin'));

    await getZambdaToken({ secrets: null });
    await getZambdaToken({ secrets: null });

    expect(getAuth0Token).toHaveBeenCalledTimes(1);
  });

  it('prefers the execution role token over a shared M2M token it already holds', async () => {
    getAuth0Token.mockResolvedValue(m2mToken('zambdas-admin'));
    await getZambdaToken({ secrets: null });

    const token = await getZambdaToken({ accessToken: 'execution-role-token', secrets: null });

    expect(token.source).toBe('execution-role');
  });
});

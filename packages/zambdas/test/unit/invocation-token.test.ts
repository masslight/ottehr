import fs from 'node:fs';
import path from 'node:path';
import { Context } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkOrCreateM2MClientToken, getZambdaToken } from '../../src/shared/auth';
import { getAuth0Token } from '../../src/shared/getAuth0Token';
import {
  executionRoleToken,
  MissingExecutionRoleTokenError,
  withExecutionRoleToken,
} from '../../src/shared/invocation-token';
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

const sourceFilesUnder = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(file);
    return entry.name.endsWith('.ts') ? [file] : [];
  });

describe("the shared M2M client's token", () => {
  // Everything above rests on this: a token that is minted anywhere else is one no invocation can refuse.
  it('is minted in one place, which every zambda goes through', () => {
    const src = path.resolve(__dirname, '../../src');
    const minting = sourceFilesUnder(src)
      .filter((file) => !file.startsWith(path.join(src, 'scripts')))
      .filter((file) => /client_credentials|oauth\/token/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(src, file));

    expect(minting).toEqual(['shared/getAuth0Token.ts']);
  });
});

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

  it('leaves the local server, the tests and code outside an invocation on the shared M2M client', async () => {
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

  describe('of a deployed invocation that was handed none', () => {
    const deployed = <T>(run: () => T): T => withExecutionRoleToken(undefined, run, { deployed: true });

    it('is refused by every function a zambda gets its own token from, and nothing is minted', async () => {
      await expect(deployed(() => getAuth0Token(SECRETS))).rejects.toThrow(MissingExecutionRoleTokenError);
      await expect(deployed(() => checkOrCreateM2MClientToken('', SECRETS))).rejects.toThrow(
        MissingExecutionRoleTokenError
      );
      await expect(deployed(() => getZambdaToken({ secrets: SECRETS }))).rejects.toThrow(
        MissingExecutionRoleTokenError
      );
      expect(mintShared).not.toHaveBeenCalled();
    });

    it('is not made up for by a token the zambda kept from an earlier invocation', async () => {
      const kept = jwt('kept-from-an-earlier-invocation');

      await expect(deployed(() => checkOrCreateM2MClientToken(kept, SECRETS))).rejects.toThrow(
        MissingExecutionRoleTokenError
      );
    });

    it('says what to do about it', () => {
      expect(() => deployed(() => executionRoleToken())).toThrow(/execution role only.*--write-roles/s);
    });

    it('does not stop a zambda that never asks for a token', async () => {
      expect(await deployed(async () => 'done')).toBe('done');
    });
  });

  describe('outside an invocation, in a function the Lambda runtime runs', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('is refused too, rather than minted for the shared M2M client', async () => {
      vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'some-zambda');

      await expect(getAuth0Token(SECRETS)).rejects.toThrow(MissingExecutionRoleTokenError);
      expect(mintShared).not.toHaveBeenCalled();
    });
  });

  describe('through wrapHandler', () => {
    // The way zambdas get their token: kept in module scope, checked on every invocation.
    let kept = '';
    const handler = wrapHandler('token-test', async (input: ZambdaInput) => {
      kept = await checkOrCreateM2MClientToken(kept, input.secrets);
      return { statusCode: 200, body: kept };
    });
    // The platform passes the Lambda context; the local server and the tests pass none.
    const lambdaContext = { functionName: 'token-test', getRemainingTimeInMillis: () => 60_000 } as Context;
    const invoke = async (accessToken?: string, context?: Context): Promise<{ statusCode: number; body: string }> =>
      (await handler({ headers: null, body: null, secrets: SECRETS, accessToken }, context as never, () => undefined))!;

    beforeEach(() => {
      kept = '';
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    it('hands a zambda the token of its own invocation, each time', async () => {
      expect((await invoke('first-role-token', lambdaContext)).body).toBe('first-role-token');
      expect((await invoke('second-role-token', lambdaContext)).body).toBe('second-role-token');
      expect(mintShared).not.toHaveBeenCalled();
    });

    it('uses the shared M2M client where nothing is deployed: the local server, the tests', async () => {
      expect((await invoke()).body).toBe(jwt('shared'));
      expect(mintShared).toHaveBeenCalledTimes(1);
    });

    it('fails a deployed invocation that is handed no token, instead of using the shared M2M client', async () => {
      const response = await invoke(undefined, lambdaContext);

      expect(response.statusCode).toBe(500);
      expect(mintShared).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(
        'Error in handler for token-test:',
        expect.any(MissingExecutionRoleTokenError)
      );
    });

    it('fails it even after an invocation that was handed one', async () => {
      expect((await invoke('role-token', lambdaContext)).statusCode).toBe(200);
      expect((await invoke(undefined, lambdaContext)).statusCode).toBe(500);
      expect(mintShared).not.toHaveBeenCalled();
    });

    it('logs which credentials a deployed invocation has', async () => {
      await invoke('role-token', lambdaContext);
      await invoke(undefined, lambdaContext);

      expect(console.log).toHaveBeenCalledWith('credentials: execution role');
      expect(console.log).toHaveBeenCalledWith('credentials: none (no execution role token)');
    });
  });
});

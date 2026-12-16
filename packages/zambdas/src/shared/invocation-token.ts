import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The execution role token of the invocation that is running.
 *
 * A zambda with an execution role (`executionRoleId` in zambdas.json) is handed a token limited to that role's
 * access policy on every invocation. `wrapHandler` puts it here for the length of the invocation, and the functions
 * a zambda gets its own token from (`getAuth0Token`, `checkOrCreateM2MClientToken`, `getZambdaToken`) return it in
 * place of the shared M2M client's token. That is how every zambda acts under its role without each one being
 * changed, and why a zambda cannot leave its role by minting a token another way: there is no other way.
 *
 * Deployed, the role's token is the only one a zambda may act with. An invocation that was handed none and asks
 * for its own token fails (`MissingExecutionRoleTokenError`) instead of falling back to the shared M2M client,
 * which can do far more than any role: a fallback would work, and hide that the role was never used. The shared
 * client is for where there are no roles: the local server, the tests, a script.
 *
 * It is kept per invocation rather than in module scope because the local server runs invocations side by side.
 */
interface Invocation {
  accessToken?: string;
  /** Run by the platform, as opposed to the local server or a test. */
  deployed: boolean;
}

const invocation = new AsyncLocalStorage<Invocation>();

/** A deployed zambda asked for its own token and was handed no execution role token to act with. */
export class MissingExecutionRoleTokenError extends Error {
  constructor() {
    super(
      'This zambda asked for a token of its own, and the invocation was not handed an execution role token. ' +
        'A deployed zambda acts under its execution role only, never with the shared M2M client. ' +
        'Check that the zambda has an executionRoleId in zambdas.json ' +
        '(`npm run zambda-permissions -- --write-roles` in packages/zambdas) and that the role is deployed.'
    );
    this.name = 'MissingExecutionRoleTokenError';
  }
}

/** Runs an invocation with its execution role token, if it was handed one, in reach of the code under it. */
export const withExecutionRoleToken = <T>(
  accessToken: string | undefined,
  run: () => T,
  { deployed = false }: { deployed?: boolean } = {}
): T => invocation.run({ accessToken, deployed }, run);

// The Lambda runtime sets this in every function it runs. It covers code that asks for a token outside an
// invocation `wrapHandler` runs, which no zambda does today.
const inLambda = (): boolean => !!process.env.AWS_LAMBDA_FUNCTION_NAME;

/**
 * The running invocation's execution role token.
 *
 * `undefined` means the shared M2M client is what there is to act with: nothing deployed is running. Deployed and
 * without a role token it throws, so no caller can go on to the shared client by mistake.
 */
export const executionRoleToken = (): string | undefined => {
  const running = invocation.getStore();
  if (running?.accessToken) return running.accessToken;
  if (running ? running.deployed : inLambda()) throw new MissingExecutionRoleTokenError();
  return undefined;
};

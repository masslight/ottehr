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
 * It is kept per invocation rather than in module scope because the local server runs invocations side by side.
 */
const invocation = new AsyncLocalStorage<{ accessToken?: string }>();

/** Runs an invocation with its execution role token, if it was handed one, in reach of the code under it. */
export const withExecutionRoleToken = <T>(accessToken: string | undefined, run: () => T): T =>
  invocation.run({ accessToken }, run);

/** The running invocation's execution role token, or `undefined` when it has none or nothing is running. */
export const executionRoleToken = (): string | undefined => invocation.getStore()?.accessToken || undefined;

import Oystehr from '@oystehr/sdk';
import { getAuth0Token } from '../shared/getAuth0Token';
import { performEffectWithEnvFile } from './helpers';
import { setZambdaExecutionRole } from './set-zambda-execution-role.helpers';

/**
 * Sets a zambda's execution role, or detaches it when the role is `none`.
 *
 * With an execution role, the Zambda service hands the zambda a token limited to that role's access policy on every
 * invocation (`accessToken` on ZambdaInput), in place of the shared M2M client the zambda would otherwise mint a
 * token from.
 *
 * Terraform runs this for every zambda whose spec has an `executionRoleId` (see zambdaExecutionRoleResource in
 * packages/spec), because the Oystehr provider cannot set the role itself. It sets the role to what it is given, so
 * it is safe to re-run and to run by hand:
 *
 *   npm run set-zambda-execution-role -- <env> <zambda id> <role id | none>
 *
 * It authenticates as the M2M client in config/.env/<env>.json, which must be allowed to update zambdas.
 */
const run = async (config: any): Promise<void> => {
  const [zambdaId, role] = process.argv.slice(3);
  if (!zambdaId || !role) {
    throw new Error('Usage: npm run set-zambda-execution-role -- <env> <zambda id> <role id | none>');
  }

  const token = await getAuth0Token(config);
  if (!token) throw new Error('Failed to fetch auth token.');
  // Built directly rather than with the shared helpers: this must reach the Zambda API itself, never a local
  // zambda server a helper would route zambda calls to.
  const oystehr = new Oystehr({ accessToken: token });

  console.log(await setZambdaExecutionRole(oystehr, zambdaId, role));
};

const main = async (): Promise<void> => {
  await performEffectWithEnvFile(run);
};

// Let failures propagate and exit non-zero so the Terraform `local-exec` provisioner (and any manual run) fails
// loudly instead of silently succeeding.
main().catch((error) => {
  console.error('Failed to set the zambda execution role: ', error);
  process.exit(1);
});

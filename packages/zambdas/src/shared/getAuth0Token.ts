import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { executionRoleToken } from './invocation-token';

/**
 * The token a zambda makes its own Oystehr calls with: its execution role's when the invocation was handed one.
 * Otherwise, and only where nothing deployed is running (the local server, the tests, a script), one minted for
 * the shared M2M client in `secrets`. A deployed invocation without a role token throws instead.
 */
export async function getAuth0Token(secrets: Secrets | null): Promise<string> {
  const roleToken = executionRoleToken();
  if (roleToken) return roleToken;

  const AUTH0_ENDPOINT = getSecret(SecretsKeys.AUTH0_ENDPOINT, secrets);
  const AUTH0_CLIENT = getSecret(SecretsKeys.AUTH0_CLIENT, secrets);
  const AUTH0_SECRET = getSecret(SecretsKeys.AUTH0_SECRET, secrets);
  const AUTH0_AUDIENCE = getSecret(SecretsKeys.AUTH0_AUDIENCE, secrets);

  console.group(`Fetch from ${AUTH0_ENDPOINT}`);
  return await fetch(AUTH0_ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: AUTH0_CLIENT,
      client_secret: AUTH0_SECRET,
      audience: AUTH0_AUDIENCE,
    }),
  })
    .then((response) => {
      if (!response.ok) {
        console.error('response issue', response);
        throw new Error(`Auth0 token request failed: ${response.status} ${response.statusText}`);
      }
      console.log('Got a response from auth0');
      return response.json() as Promise<{ access_token: string }>;
    })
    .then((response) => {
      console.groupEnd();
      console.debug(`Fetch from ${AUTH0_ENDPOINT} success`);
      return response.access_token;
    })
    .catch((error: any) => {
      console.error('error', error);
      throw new Error(error.message);
    });
}

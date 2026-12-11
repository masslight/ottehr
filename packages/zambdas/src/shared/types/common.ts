import { Secrets } from 'utils/lib/secrets';

export interface ZambdaInput {
  headers: any | null;
  body: string | null;
  secrets: Secrets | null;
  // Set by the Zambda service on every invocation of a zambda that has an execution role (`executionRoleId` in
  // zambdas.json): a token limited to that role's access policy. Absent for a zambda without one, and on the
  // local server, which has no Zambda service to mint it.
  accessToken?: string;
}

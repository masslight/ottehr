import Oystehr from '@oystehr/sdk';

/** An SDK error for a request Oystehr answered with a refusal. `statusCode` is the HTTP status of that answer. */
export type RefusedRequestError = Oystehr.OystehrSdkError & { statusCode: number };

/**
 * Whether a failed SDK call was answered and refused by Oystehr, as opposed to never answered or failing for
 * another reason. Callers then branch on `statusCode`, the HTTP status: `code` is the response body's own code
 * when the body has one.
 */
export function isRefusedByOystehr(error: unknown): error is RefusedRequestError {
  return error instanceof Oystehr.OystehrSdkError && error.statusCode !== undefined;
}

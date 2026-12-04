import Oystehr from '@oystehr/sdk';

/** The role argument that detaches a zambda's execution role instead of setting one. */
export const DETACH_EXECUTION_ROLE = 'none';

/**
 * Sets the zambda's execution role to `role`, or detaches it when `role` is `none`, and returns a line describing
 * what the zambda has now. Throws when the Zambda API answers with a different role than was asked for: an API
 * that ignored the field would otherwise leave the zambda on the shared M2M client without anything failing.
 */
export const setZambdaExecutionRole = async (
  oystehr: Pick<Oystehr, 'zambda'>,
  zambdaId: string,
  role: string
): Promise<string> => {
  // The API detaches the role on an explicit null, which the SDK's params type leaves out.
  const executionRoleId = (role === DETACH_EXECUTION_ROLE ? null : role) as string;

  const updated = await oystehr.zambda.update({ id: zambdaId, executionRoleId });

  const actual = updated.executionRoleId ?? null;
  if (actual !== executionRoleId) {
    throw new Error(
      `Zambda ${updated.name} (${zambdaId}) has execution role ${
        actual ?? DETACH_EXECUTION_ROLE
      } after the update, not ${role}.`
    );
  }
  return `Zambda ${updated.name} (${zambdaId}): execution role is now ${actual ?? DETACH_EXECUTION_ROLE}.`;
};

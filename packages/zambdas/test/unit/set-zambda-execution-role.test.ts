import Oystehr from '@oystehr/sdk';
import { describe, expect, it, vi } from 'vitest';
import { setZambdaExecutionRole } from '../../src/scripts/set-zambda-execution-role.helpers';

// Answers an update the way the Zambda API does: with the zambda as it is afterwards.
const zambdaApi = (
  afterUpdate: (params: { executionRoleId?: string | null }) => { executionRoleId?: string }
): { oystehr: Pick<Oystehr, 'zambda'>; update: ReturnType<typeof vi.fn> } => {
  const update = vi.fn(async (params: { id: string; executionRoleId?: string | null }) => ({
    id: params.id,
    name: 'get-appointments',
    ...afterUpdate(params),
  }));
  return { oystehr: { zambda: { update } } as unknown as Pick<Oystehr, 'zambda'>, update };
};

const applied = (params: { executionRoleId?: string | null }): { executionRoleId?: string } =>
  params.executionRoleId ? { executionRoleId: params.executionRoleId } : {};

describe('setZambdaExecutionRole', () => {
  it('sets the role on the zambda', async () => {
    const { oystehr, update } = zambdaApi(applied);

    const outcome = await setZambdaExecutionRole(oystehr, 'zambda-1', 'role-1');

    expect(update).toHaveBeenCalledWith({ id: 'zambda-1', executionRoleId: 'role-1' });
    expect(outcome).toBe('Zambda get-appointments (zambda-1): execution role is now role-1.');
  });

  it('detaches the role with an explicit null when the role is "none"', async () => {
    const { oystehr, update } = zambdaApi(applied);

    const outcome = await setZambdaExecutionRole(oystehr, 'zambda-1', 'none');

    expect(update).toHaveBeenCalledWith({ id: 'zambda-1', executionRoleId: null });
    expect(outcome).toBe('Zambda get-appointments (zambda-1): execution role is now none.');
  });

  it('fails when the zambda does not come back with the role it was given', async () => {
    const { oystehr } = zambdaApi(() => ({}));

    await expect(setZambdaExecutionRole(oystehr, 'zambda-1', 'role-1')).rejects.toThrow(
      'has execution role none after the update, not role-1'
    );
  });

  it('fails when a detached zambda still has a role', async () => {
    const { oystehr } = zambdaApi(() => ({ executionRoleId: 'role-1' }));

    await expect(setZambdaExecutionRole(oystehr, 'zambda-1', 'none')).rejects.toThrow(
      'has execution role role-1 after the update, not none'
    );
  });
});

import Oystehr from '@oystehr/sdk';
import { describe, expect, it, vi } from 'vitest';
import { getRoleId } from '../../src/shared/rolesUtils';

const clientWithRoles = (
  roles: { id: string; name: string }[]
): { oystehr: Oystehr; list: ReturnType<typeof vi.fn> } => {
  const list = vi.fn().mockResolvedValue(roles);
  return { oystehr: { role: { list } } as unknown as Oystehr, list };
};

describe('getRoleId', () => {
  it("finds a role of the client's project by its name", async () => {
    const { oystehr, list } = clientWithRoles([
      { id: 'role-1', name: 'Provider' },
      { id: 'role-2', name: 'Staff' },
    ]);

    await expect(getRoleId('Staff', oystehr)).resolves.toBe('role-2');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('fails when the project has no role of that name', async () => {
    const { oystehr } = clientWithRoles([{ id: 'role-1', name: 'Provider' }]);

    await expect(getRoleId('Staff', oystehr)).rejects.toThrow('Role not found');
  });
});

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RoleType } from 'utils/lib/types/api/user.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const roles = vi.hoisted(() => ({ current: [] as RoleType[] }));

vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({
    email: 'front.desk@example.com',
    hasRole: (wanted: RoleType[]) => wanted.some((role) => roles.current.includes(role)),
  }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useCheckPractitionerEnrollment: () => ({ data: undefined, isFetched: false, refetch: vi.fn() }),
  useEnrollPractitionerToERX: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useConnectPractitionerToERX: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('src/features/notifications/ProviderNotifications', () => ({
  ProviderNotifications: () => <div data-testid="notifications-bell" />,
}));
vi.mock('src/components/CommandPaletteSearchButton', () => ({ CommandPaletteSearchButton: () => null }));

import { UserMenu } from '../../src/components/navigation/UserMenu';

const renderMenu = (): void => {
  render(
    <MemoryRouter>
      <UserMenu />
    </MemoryRouter>
  );
};

describe('UserMenu notifications bell', () => {
  beforeEach(() => {
    roles.current = [];
  });

  it.each([
    RoleType.Staff,
    RoleType.Manager,
    RoleType.Administrator,
    RoleType.CustomerSupport,
    RoleType.Provider,
    RoleType.Clinician,
  ])('shows the bell to a %s user', (role) => {
    roles.current = [role];
    renderMenu();
    expect(screen.getByTestId('notifications-bell')).toBeInTheDocument();
  });

  it.each([RoleType.Inactive, RoleType.BillingAdmin])('hides the bell from a user who is only %s', (role) => {
    roles.current = [role];
    renderMenu();
    expect(screen.queryByTestId('notifications-bell')).not.toBeInTheDocument();
  });
});

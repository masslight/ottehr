import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { RoleType } from 'utils/lib/types/api/user.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERXSurescriptsBody } from '../../src/features/visits/in-person/components/erx/ERXSurescriptsBody';

const mocks = vi.hoisted(() => ({
  roles: [] as string[],
  checkPractitionerEnrollment: vi.fn(),
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/api/api', () => ({
  checkPractitionerEnrollment: (...args: unknown[]) => mocks.checkPractitionerEnrollment(...args),
}));
vi.mock('src/hooks/useAuthToken', () => ({ useAuthToken: () => 'user-token' }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({
    profileResource: { resourceType: 'Practitioner', id: 'practitioner-1' },
    hasRole: (roles: string[]) => roles.some((role) => mocks.roles.includes(role)),
  }),
}));
vi.mock('../../src/features/visits/shared/components/PageTitle', () => ({ PageTitle: () => null }));
vi.mock('../../src/features/visits/in-person/components/erx/OrderPrescriptionForm', () => ({
  OrderPrescriptionForm: () => <div data-testid="order-form">order form</div>,
}));

const renderBody = (): void => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ERXSurescriptsBody />
    </QueryClientProvider>
  );
};

// Review item 100: only a provider enrolls in eRx v4, on this page as in the user menu.
describe('eRx (Surescripts) page: Enroll', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    mocks.checkPractitionerEnrollment.mockResolvedValue({ registered: false });
  });

  it("offers Enroll to a provider who isn't registered", async () => {
    mocks.roles = [RoleType.Provider];
    renderBody();
    expect(await screen.findByText('You are not enrolled in Surescripts e-prescribing.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enroll' })).toBeInTheDocument();
  });

  it("doesn't offer Enroll to anyone who isn't a provider", async () => {
    mocks.roles = [RoleType.Staff, RoleType.Administrator];
    renderBody();
    expect(await screen.findByText('You are not enrolled in Surescripts e-prescribing.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enroll' })).not.toBeInTheDocument();
  });

  // Review item 109: eRx v4 answers the check with 403 for a role it gives no eRx access, which isn't an outage.
  it("reads eRx v4's 403 on the check as not enrolled", async () => {
    const { checkPractitionerEnrollment } = await vi.importActual<typeof import('src/api/api')>('src/api/api');
    mocks.checkPractitionerEnrollment.mockImplementation(checkPractitionerEnrollment);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'Forbidden', code: '4031' }), { status: 403 }))
    );
    mocks.roles = [RoleType.Staff];
    renderBody();
    expect(await screen.findByText('You are not enrolled in Surescripts e-prescribing.')).toBeInTheDocument();
    expect(screen.queryByText(/Unable to check your Surescripts registration/)).not.toBeInTheDocument();
  });
});

describe('eRx (Surescripts) page: the order form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.roles = [RoleType.Provider];
  });

  it('shows an enrolled prescriber the order form', async () => {
    mocks.checkPractitionerEnrollment.mockResolvedValue({ registered: true });
    renderBody();
    expect(await screen.findByText('order form')).toBeInTheDocument();
    expect(screen.queryByText('You are not enrolled in Surescripts e-prescribing.')).not.toBeInTheDocument();
  });

  it('shows no order form to someone not enrolled', async () => {
    mocks.checkPractitionerEnrollment.mockResolvedValue({ registered: false });
    renderBody();
    expect(await screen.findByText('You are not enrolled in Surescripts e-prescribing.')).toBeInTheDocument();
    expect(screen.queryByText('order form')).not.toBeInTheDocument();
  });
});

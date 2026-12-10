import Oystehr from '@oystehr/sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: vi.fn(),
}));

vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetMedicationsSearch: vi.fn(),
  ExtractObjectType: undefined,
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

import { enqueueSnackbar } from 'notistack';
import { useGetMedicationsSearch } from 'src/features/visits/shared/stores/appointment/appointment.queries';
import { useApiClients } from 'src/hooks/useAppClients';
import AddMedicationPage from '../../src/pages/configuration/AddMedicationPage';

const execute = vi.fn();
const mockOystehrZambda = { zambda: { execute } } as any;

const createWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

const mockMedication = {
  id: 1,
  routedDoseFormDrugId: 98765,
  name: 'Ibuprofen',
  strength: '200mg',
  ndc: '12345-678-90',
  rxcui: '5640',
  isObsolete: false,
};

describe('AddMedicationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useApiClients).mockReturnValue({ oystehrZambda: mockOystehrZambda });
    vi.mocked(useGetMedicationsSearch).mockReturnValue({ isFetching: false, data: [] } as any);
    execute.mockResolvedValue({ status: 200, output: { resourceType: 'Medication', id: 'new-med' } });
  });

  it('renders add medication form', () => {
    render(<AddMedicationPage />, { wrapper: createWrapper() });
    expect(screen.getByRole('heading', { name: 'Add medication' })).toBeInTheDocument();
    expect(screen.getAllByLabelText(/name/i).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/^cpt/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^hcpcs/i)).not.toBeInTheDocument();
  });

  it('renders Create Medication submit button', () => {
    render(<AddMedicationPage />, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: /create medication/i })).toBeInTheDocument();
  });

  it('shows medication search results in autocomplete', () => {
    vi.mocked(useGetMedicationsSearch).mockReturnValue({ isFetching: false, data: [mockMedication] } as any);
    render(<AddMedicationPage />, { wrapper: createWrapper() });
    expect(screen.getByLabelText(/name/i)).toBeInTheDocument();
  });

  it('renders without errors while search is in progress', () => {
    vi.mocked(useGetMedicationsSearch).mockReturnValue({ isFetching: true, data: [] } as any);
    render(<AddMedicationPage />, { wrapper: createWrapper() });
    expect(screen.getByRole('heading', { name: 'Add medication' })).toBeInTheDocument();
  });

  it('shows breadcrumbs with correct navigation', () => {
    render(<AddMedicationPage />, { wrapper: createWrapper() });
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Medications')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Add medication' })).toBeInTheDocument();
  });

  describe('adding a vaccine', () => {
    const pickVaccine = async (
      user: ReturnType<typeof userEvent.setup>,
      search: string,
      option: string
    ): Promise<void> => {
      await user.type(screen.getByRole('combobox', { name: /Vaccines/ }), search);
      await user.click(await screen.findByRole('option', { name: option }));
    };

    beforeEach(() => {
      window.history.pushState({}, '', '/admin/medications/add');
    });

    it('starts as Add medication and becomes Add vaccine when Vaccine is picked', async () => {
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      expect(screen.getByRole('button', { name: 'Medication' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('combobox', { name: /Vaccines/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Vaccine' }));

      expect(screen.getByRole('heading', { name: 'Add vaccine' })).toBeInTheDocument();
      expect(screen.getAllByText('Add vaccine')).toHaveLength(2);
      expect(screen.getByRole('combobox', { name: /Vaccines/ })).toBeInTheDocument();
      expect(screen.queryByLabelText(/Medication Name/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add Vaccine' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /create medication/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Medication' }));
      expect(screen.getByRole('heading', { name: 'Add medication' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create Medication' })).toBeInTheDocument();
    });

    it('adds a vaccine picked from the CVX list by its CVX code and opens its page', async () => {
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));
      await pickVaccine(user, 'DTaP-Hep', 'DTaP-Hep B-IPV (CVX 110)');

      await user.click(screen.getByRole('button', { name: 'Add Vaccine' }));

      await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
      expect(execute).toHaveBeenCalledWith({ id: 'create-in-house-medication', vaccine: { cvx: '110' } });
      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith('Vaccine added', { variant: 'success' }));
      expect(window.location.pathname).toBe('/admin/medication/new-med');
    });

    it('adds several vaccines in one go, one request each, and returns to the catalog', async () => {
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));
      await pickVaccine(user, 'DTaP-Hep', 'DTaP-Hep B-IPV (CVX 110)');
      await pickVaccine(user, 'MMR', 'MMR (CVX 03)');

      await user.click(screen.getByRole('button', { name: 'Add 2 Vaccines' }));

      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      expect(execute.mock.calls.map(([parameters]) => parameters)).toEqual([
        { id: 'create-in-house-medication', vaccine: { cvx: '110' } },
        { id: 'create-in-house-medication', vaccine: { cvx: '03' } },
      ]);
      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith('2 vaccines added', { variant: 'success' }));
      expect(window.location.pathname).toBe('/admin/medications');
    });

    it('adds nothing until a vaccine is picked', async () => {
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));

      await user.click(screen.getByRole('button', { name: 'Add Vaccine' }));

      expect(execute).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/admin/medications/add');
    });

    it('stays on the page and says how many were added, and why it stopped, when one fails', async () => {
      execute
        .mockResolvedValueOnce({ status: 200, output: { resourceType: 'Medication', id: 'first' } })
        .mockRejectedValueOnce(
          new Oystehr.OystehrSdkError({
            message: 'You are not authorized to perform this action',
            code: APIErrorCode.NOT_AUTHORIZED,
          })
        );
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));
      await pickVaccine(user, 'DTaP-Hep', 'DTaP-Hep B-IPV (CVX 110)');
      await pickVaccine(user, 'MMR', 'MMR (CVX 03)');

      await user.click(screen.getByRole('button', { name: 'Add 2 Vaccines' }));

      await waitFor(() =>
        expect(enqueueSnackbar).toHaveBeenCalledWith(
          '1 vaccine added before this error: You are not authorized to perform this action',
          { variant: 'error' }
        )
      );
      expect(window.location.pathname).toBe('/admin/medications/add');
    });

    it('shows the internal-error message when the first request fails without a reason', async () => {
      execute.mockRejectedValueOnce({});
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));
      await pickVaccine(user, 'MMR', 'MMR (CVX 03)');

      await user.click(screen.getByRole('button', { name: 'Add Vaccine' }));

      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith('Internal Service Error', { variant: 'error' }));
      expect(window.location.pathname).toBe('/admin/medications/add');
    });

    it.each([
      [
        "the server's reason when it rejects the vaccine",
        new Oystehr.OystehrSdkError({
          message: 'You are not authorized to access this data',
          code: APIErrorCode.NOT_AUTHORIZED,
        }),
        'You are not authorized to access this data',
      ],
      [
        'the internal-error message when the server sends no message',
        new Oystehr.OystehrSdkError({
          message: { status: 500, output: { error: 'Internal error' } } as unknown as string,
          code: 500,
        }),
        'Internal Service Error',
      ],
      [
        'the internal-error message when the error carries an object instead of a message',
        { message: { error: 'Internal error' } },
        'Internal Service Error',
      ],
      [
        'the internal-error message when the server sends a blank message',
        new Oystehr.OystehrSdkError({ message: '   ', code: 500 }),
        'Internal Service Error',
      ],
    ])('says %s, stays on the page and lets the user try again', async (_case, error, toast) => {
      execute.mockRejectedValueOnce(error);
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.click(screen.getByRole('button', { name: 'Vaccine' }));
      await pickVaccine(user, 'MMR', 'MMR (CVX 03)');

      await user.click(screen.getByRole('button', { name: 'Add Vaccine' }));

      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith(toast, { variant: 'error' }));
      expect(window.location.pathname).toBe('/admin/medications/add');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add Vaccine' })).toBeEnabled());
    });
  });

  describe('adding a medication', () => {
    beforeEach(() => {
      window.history.pushState({}, '', '/admin/medications/add');
      vi.mocked(useGetMedicationsSearch).mockReturnValue({ isFetching: false, data: [mockMedication] } as any);
    });

    it.each([
      [
        "the server's reason when it rejects the medication",
        new Oystehr.OystehrSdkError({
          message: 'You are not authorized to access this data',
          code: APIErrorCode.NOT_AUTHORIZED,
        }),
        'You are not authorized to access this data',
      ],
      [
        'the internal-error message when the server sends no message',
        new Oystehr.OystehrSdkError({
          message: { status: 500, output: { error: 'Internal error' } } as unknown as string,
          code: 500,
        }),
        'Internal Service Error',
      ],
      [
        'the internal-error message when the server sends a blank message',
        new Oystehr.OystehrSdkError({ message: '   ', code: 500 }),
        'Internal Service Error',
      ],
    ])('shows %s, stays on the page and lets the user try again', async (_case, error, toast) => {
      execute.mockRejectedValueOnce(error);
      const user = userEvent.setup();
      render(<AddMedicationPage />, { wrapper: createWrapper() });
      await user.type(screen.getByRole('combobox', { name: /Medication Name/ }), 'Ibu');
      await user.click(await screen.findByRole('option', { name: 'Ibuprofen (200mg)' }));

      await user.click(screen.getByRole('button', { name: 'Create Medication' }));

      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith(toast, { variant: 'error' }));
      expect(window.location.pathname).toBe('/admin/medications/add');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Create Medication' })).toBeEnabled());
    });
  });
});

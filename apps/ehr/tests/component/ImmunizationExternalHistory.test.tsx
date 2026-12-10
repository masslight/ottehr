// "Immunization history": the doses administered externally listed with the administered orders, tagged External,
// and deleted from there.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PatientImmunizationRecord } from 'utils/lib/types/data/immunization/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const { deleteExternal, getPatientImmunizations, enqueueSnackbar, history } = vi.hoisted(() => ({
  deleteExternal: vi.fn(),
  getPatientImmunizations: vi.fn(),
  enqueueSnackbar: vi.fn(),
  history: { records: [] as unknown[], orders: [] as unknown[] },
}));

vi.mock('notistack', () => ({ enqueueSnackbar }));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'enc-1' }, isLoading: false }),
}));

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGetImmunizationOrders: () => ({ data: { orders: history.orders }, isLoading: false }),
  useGetPatientImmunizations: (patientId: string | undefined) => {
    getPatientImmunizations(patientId);
    return { data: patientId ? { immunizations: history.records } : undefined, isLoading: false };
  },
  useDeleteExternalImmunization: () => ({ mutateAsync: deleteExternal, isPending: false }),
}));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { OrderHistoryTable } from '../../src/features/immunization/components/OrderHistoryTable';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const external = (id: string, record: Partial<PatientImmunizationRecord>): PatientImmunizationRecord => ({
  id,
  vaccineName: 'DTaP',
  external: true,
  dateUnknown: !record.dateGiven,
  ...record,
});

const DTAP = external('imm-dtap', {
  dateGiven: '2026-03-02',
  place: 'Mercy Pediatrics',
  source: 'written-record',
  lot: 'U7421AA',
  manufacturer: 'Sanofi Pasteur',
});
const UNDATED_MMR = external('imm-mmr', { vaccineName: 'MMR' });
// A dose given here has a record of its own once administered orders write one; its order already lists it.
const GIVEN_HERE: PatientImmunizationRecord = {
  id: 'imm-given',
  vaccineName: 'Hib (PRP-T)',
  external: false,
  dateGiven: '2026-11-10T10:15:00.000Z',
  dateUnknown: false,
  medicationAdministrationId: 'order-1',
};

const ADMINISTERED_ORDER = {
  id: 'order-1',
  status: 'administered',
  encounterId: 'enc-1',
  details: {
    medication: { id: '48', name: 'Hib (PRP-T)' },
    dose: '0.5',
    units: 'ml',
    orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
    orderedDateTime: '2026-11-10T10:00:00.000Z',
  },
  administrationDetails: {
    administeredDateTime: '2026-11-10T10:15:00.000Z',
    administeredProvider: { id: 'nurse-1', name: 'J. Nurse' },
  },
};

const renderHistory = (props: Partial<Parameters<typeof OrderHistoryTable>[0]> = {}): void => {
  render(
    <MemoryRouter>
      <OrderHistoryTable showActions={false} administeredOnly immunizationInput={{ patientId: 'pat-1' }} {...props} />
    </MemoryRouter>
  );
};

const externalRow = (id: string): HTMLElement =>
  screen.getByTestId(dataTestIds.immunizationPage.externalImmunizationRow(id));

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('Immunization history with doses administered externally', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteExternal.mockResolvedValue({ immunizationId: 'imm-dtap' });
    history.records = [DTAP, UNDATED_MMR, GIVEN_HERE];
    history.orders = [ADMINISTERED_ORDER];
  });

  it('lists an external dose tagged External, with where it was given, the source, the lot and the date', () => {
    renderHistory();

    const row = externalRow('imm-dtap');
    expect(row).toHaveTextContent('DTaP');
    expect(row).toHaveTextContent('Mercy Pediatrics');
    expect(row).toHaveTextContent('from a written record · lot U7421AA · Sanofi Pasteur');
    expect(row).toHaveTextContent('03/02/2026');
    expect(row).toHaveTextContent('EXTERNAL');
    expect(getPatientImmunizations).toHaveBeenCalledWith('pat-1');
  });

  it('reads a dose with no date as "Date unknown" and one with no source as source unspecified', () => {
    renderHistory();

    const row = externalRow('imm-mmr');
    expect(row).toHaveTextContent('MMR');
    expect(row).toHaveTextContent('Date unknown');
    expect(row).toHaveTextContent('from source unspecified');
  });

  it('keeps listing the administered orders as before, and gives a dose given here no second row', () => {
    renderHistory();

    expect(screen.getByTestId(dataTestIds.immunizationPage.marTableRow('order-1'))).toHaveTextContent('Hib (PRP-T)');
    expect(screen.getAllByText('Hib (PRP-T)')).toHaveLength(1);
    expect(screen.queryByTestId(dataTestIds.immunizationPage.externalImmunizationRow('imm-given'))).toBeNull();
    expect(screen.queryByText('No items')).not.toBeInTheDocument();
  });

  it('says "No items" only when there are neither orders nor external doses', () => {
    history.orders = [];
    history.records = [DTAP];
    const { unmount } = render(
      <MemoryRouter>
        <OrderHistoryTable showActions={false} administeredOnly immunizationInput={{ patientId: 'pat-1' }} />
      </MemoryRouter>
    );
    expect(screen.queryByText('No items')).not.toBeInTheDocument();
    unmount();

    history.records = [];
    renderHistory();
    expect(screen.getByText('No items')).toBeInTheDocument();
  });

  it("does not load or list them in the visit's own orders table", () => {
    renderHistory({ administeredOnly: false, immunizationInput: undefined });

    expect(getPatientImmunizations).toHaveBeenCalledWith(undefined);
    expect(screen.queryByText('EXTERNAL')).not.toBeInTheDocument();
  });

  it('offers no delete where the history is read-only', () => {
    renderHistory();

    expect(screen.queryByTestId(dataTestIds.immunizationPage.externalImmunizationDeleteButton)).toBeNull();
  });

  it('deletes an external dose after a confirmation that names it', async () => {
    const user = userEvent.setup();
    renderHistory({ canDeleteExternal: true });

    await user.click(
      within(externalRow('imm-dtap')).getByTestId(dataTestIds.immunizationPage.externalImmunizationDeleteButton)
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Delete external immunization');
    expect(dialog).toHaveTextContent(
      'Are you sure you want to delete DTaP, administered externally (given 03/02/2026), from the immunization history?'
    );
    expect(deleteExternal).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Delete Immunization' }));

    await waitFor(() => expect(deleteExternal).toHaveBeenCalledTimes(1));
    expect(deleteExternal).toHaveBeenCalledWith({ immunizationId: 'imm-dtap', patientId: 'pat-1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(enqueueSnackbar).not.toHaveBeenCalled();
  });

  it('cancelling the confirmation deletes nothing', async () => {
    const user = userEvent.setup();
    renderHistory({ canDeleteExternal: true });

    await user.click(
      within(externalRow('imm-mmr')).getByTestId(dataTestIds.immunizationPage.externalImmunizationDeleteButton)
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('delete MMR, administered externally (date unknown)');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deleteExternal).not.toHaveBeenCalled();
  });

  it('says so when the delete fails, and keeps the row', async () => {
    deleteExternal.mockRejectedValueOnce({ message: 'The record is not an externally administered immunization' });
    const user = userEvent.setup();
    renderHistory({ canDeleteExternal: true });

    await user.click(
      within(externalRow('imm-dtap')).getByTestId(dataTestIds.immunizationPage.externalImmunizationDeleteButton)
    );
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete Immunization' }));

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledTimes(1));
    expect(enqueueSnackbar.mock.calls[0][1]).toEqual({ variant: 'error' });
    expect(externalRow('imm-dtap')).toBeInTheDocument();
  });
});

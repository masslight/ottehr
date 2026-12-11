import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PharmacySearchResult } from 'utils/lib/types/api/erx-search.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPrescriptionForm } from '../../src/features/visits/in-person/components/erx/OrderPrescriptionForm';

const PREFERRED: PharmacySearchResult = {
  ncpdpId: '0002026',
  npi: '1234567893',
  name: 'Sample Pharmacy One',
  phone: '5125559999',
  address: '123 MAIN ST, WASHINGTON, DC 20001',
};
const PICKED: PharmacySearchResult = {
  ncpdpId: '0000031',
  npi: '1245319599',
  name: 'Sample Pharmacy Two',
  phone: '5125550123',
  address: '123 EXAMPLE ST, WASHINGTON, DC 20001',
};

const mocks = vi.hoisted(() => ({
  preferred: null as PharmacySearchResult | null,
  readOnly: false,
  pharmacySearchProps: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ patient: { resourceType: 'Patient', id: 'patient-1', name: [{ given: ['Ana'] }] } }),
  useSaveChartData: () => ({ mutateAsync: vi.fn() }),
}));
// The prescriptions under the pharmacy have their own tests.
vi.mock('../../src/features/visits/in-person/components/erx/PrescriptionSentences', () => ({
  PrescriptionSentences: () => null,
}));
vi.mock('src/hooks/useEvolveUser', () => ({ default: () => undefined }));
vi.mock('../../src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({ chartData: { diagnosis: [] }, setPartialChartData: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/hooks/useOrderPrescription', () => ({
  useOrderPrescription: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/AllergiesContainer', () => ({
  AllergiesContainer: () => null,
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/MedicationsContainer', () => ({
  MedicationsContainer: () => null,
}));
vi.mock('../../src/features/visits/in-person/components/erx/useVisitWeight', () => ({
  useVisitWeight: () => undefined,
  useVisitHeight: () => undefined,
  useVisitAllergies: () => undefined,
  useErxSendDataLoading: () => false,
  useErxSendDataFailed: () => undefined,
  useVisitVitalsLoad: () => undefined,
}));
vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: mocks.readOnly }),
}));
vi.mock('../../src/features/visits/shared/hooks/useChartSection', () => ({
  useChartSection: () => ({
    data: {
      preferredPharmacies: [{ name: 'Sample Pharmacy One', address: '123 Main St', primary: true }],
      prescribedMedications: [{ pharmacyId: '0000031' }, { pharmacyId: '0000031' }, { pharmacyId: undefined }],
    },
  }),
}));
vi.mock('../../src/features/visits/shared/hooks/useErxPharmacies', () => ({
  usePreferredPharmacy: () => ({ data: mocks.preferred }),
  usePharmaciesByNcpdpId: () => [],
}));
// The picker has its own tests; here it hands back a pharmacy.
vi.mock('../../src/features/visits/in-person/components/erx/PharmacySearch', () => ({
  PharmacySearch: (props: { onPick: (pharmacy: PharmacySearchResult) => void }) => {
    mocks.pharmacySearchProps(props);
    return (
      <button type="button" onClick={() => props.onPick(PICKED)}>
        pick Sample Pharmacy Two
      </button>
    );
  },
}));

const pharmacyLine = (): HTMLElement => screen.getByText(/Send to/).closest('div')!;

describe('eRx order form: pharmacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preferred = null;
    mocks.readOnly = false;
  });

  it("reads the patient's preferred pharmacy until another is picked", async () => {
    mocks.preferred = PREFERRED;
    const user = userEvent.setup();
    render(<OrderPrescriptionForm />);
    expect(pharmacyLine()).toHaveTextContent('Sample Pharmacy One (preferred)');
    expect(pharmacyLine()).toHaveTextContent('123 MAIN ST, WASHINGTON, DC 20001');

    await user.click(within(pharmacyLine()).getByRole('button', { name: /Sample Pharmacy One/ }));
    await user.click(await screen.findByRole('button', { name: 'pick Sample Pharmacy Two' }));

    expect(pharmacyLine()).toHaveTextContent('Sample Pharmacy Two');
    expect(pharmacyLine()).not.toHaveTextContent('(preferred)');
    expect(screen.queryByRole('button', { name: 'pick Sample Pharmacy Two' })).not.toBeInTheDocument();
  });

  it("offers the patient's saved pharmacy and the visit's earlier pharmacies, once each", async () => {
    const user = userEvent.setup();
    render(<OrderPrescriptionForm />);
    await user.click(within(pharmacyLine()).getByRole('button', { name: /pharmacy/i }));
    await screen.findByRole('button', { name: 'pick Sample Pharmacy Two' });

    expect(mocks.pharmacySearchProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        onFile: expect.objectContaining({ firstName: 'Ana', saved: expect.objectContaining({ primary: true }) }),
        sentBefore: [{ ncpdpId: '0000031' }],
      })
    );
  });
});

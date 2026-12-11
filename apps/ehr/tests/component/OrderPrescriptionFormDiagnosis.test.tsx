import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrescriptionQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPrescriptionForm } from '../../src/features/visits/in-person/components/erx/OrderPrescriptionForm';
import { detailed } from './helpers/erxProducts';

const STREP = { code: 'J02.0', display: 'Streptococcal pharyngitis' };
const PHARMACY = {
  ncpdpId: '0002026',
  npi: '1234567893',
  name: 'Sample Pharmacy One',
  phone: '5125559999',
  address: '123 Main St, Washington, DC 20001',
};
const AMOX_STREP: PrescriptionQuickPickData = {
  id: 'qp-strep',
  name: 'Amox strep',
  ...detailed({ ndc: '00093416173', description: 'Amoxicillin 400 mg/5ml Susp' }),
  medicationDescription: 'Amoxicillin 400 mg/5ml Susp',
  quantityValue: 100,
  quantityUnit: 'Milliliter',
  daysSupply: 10,
  numberOfRefills: 0,
  patientInstructions: 'Take 5 mL by mouth twice daily for 10 days.',
  diagnosis: STREP,
};

const mocks = vi.hoisted(() => ({
  orderPrescription: vi.fn(),
  saveChartData: vi.fn(),
  setPartialChartData: vi.fn(),
  chartDiagnoses: [] as { code: string; display: string; isPrimary?: boolean }[],
  weight: undefined as { kg: number; takenAt?: string; thisVisit: boolean } | undefined,
  height: undefined as { cm: number; takenAt?: string } | undefined,
  allergies: undefined as { name: string; adverseEvent: 'Allergy to substance'; source: 'Clinician' }[] | undefined,
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/api/api', () => ({ createPrescriptionQuickPick: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: undefined }) }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ profileResource: { id: 'practitioner-1' }, hasRole: () => false }),
}));
vi.mock('src/hooks/useMergedQuickPicks', () => ({
  useMergedPrescriptionQuickPicks: () => ({ quickPicks: [AMOX_STREP], refetch: vi.fn() }),
  useMergedPrescriptionSetQuickPicks: () => ({ quickPicks: [] }),
}));
vi.mock('../../src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({
    chartData: { diagnosis: mocks.chartDiagnoses },
    setPartialChartData: mocks.setPartialChartData,
  }),
}));
vi.mock('../../src/features/visits/shared/hooks/useChartSection', () => ({
  useChartSection: () => ({
    data: { preferredPharmacies: [{ name: PHARMACY.name, primary: true }] },
    refetch: vi.fn(),
  }),
}));
// The saved pharmacy matches the directory.
vi.mock('../../src/features/visits/shared/hooks/useErxPharmacies', () => ({
  usePreferredPharmacy: () => ({ data: PHARMACY }),
  usePharmaciesByNcpdpId: () => [],
}));
vi.mock('../../src/features/visits/shared/hooks/useErxSearch', () => ({
  useSearchMedications: () => ({ data: [], isFetching: false, isError: false }),
}));
vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: false }),
}));
vi.mock('../../src/features/visits/shared/hooks/useOrderPrescription', () => ({
  useOrderPrescription: () => ({ mutateAsync: mocks.orderPrescription }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({
    patient: { resourceType: 'Patient', id: 'patient-1' },
    encounter: { resourceType: 'Encounter', id: 'encounter-1', status: 'in-progress' },
  }),
  useSaveChartData: () => ({ mutateAsync: mocks.saveChartData }),
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/AllergiesContainer', () => ({
  AllergiesContainer: () => null,
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/MedicationsContainer', () => ({
  MedicationsContainer: () => null,
}));
vi.mock('../../src/features/visits/in-person/components/erx/useVisitWeight', () => ({
  useVisitWeight: () => mocks.weight,
  useVisitHeight: () => mocks.height,
  useVisitAllergies: () => mocks.allergies,
  useErxSendDataLoading: () => false,
  useErxSendDataFailed: () => undefined,
  useVisitVitalsLoad: () => undefined,
}));
vi.mock('../../src/features/admin/patient-education/useIcd10SearchInput', () => ({
  useIcd10SearchInput: () => ({ inputValue: '', setInputValue: () => undefined, options: [], isFetching: false }),
}));

const sendQuickPick = async (
  beforeSend?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>
): Promise<void> => {
  const user = userEvent.setup();
  render(<OrderPrescriptionForm />);
  await user.click(screen.getByRole('button', { name: /^medication/ }));
  await user.click(
    within(screen.getByRole('listbox', { name: 'Prescription sets and quick picks' })).getByText('Amox strep')
  );
  await beforeSend?.(user);
  await user.click(screen.getByRole('button', { name: 'Send Prescription' }));
  await waitFor(() => expect(mocks.orderPrescription).toHaveBeenCalledTimes(1));
};

describe('Order prescription form: a quick pick’s diagnosis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartDiagnoses = [];
    mocks.weight = undefined;
    mocks.height = undefined;
    mocks.orderPrescription.mockResolvedValue({});
    mocks.saveChartData.mockResolvedValue({ chartData: { diagnosis: [] } });
  });

  it('goes with the prescription and is added to a visit without it, as its primary diagnosis', async () => {
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0]).toMatchObject({
      diagnosisCode: STREP.code,
      diagnosisDescription: STREP.display,
    });
    await waitFor(() => expect(mocks.saveChartData).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).toHaveBeenCalledWith({ diagnosis: [{ ...STREP, isPrimary: true }] });
  });

  it('is added after the visit’s own diagnoses, not as the primary one', async () => {
    mocks.chartDiagnoses = [{ code: 'R50.9', display: 'Fever, unspecified', isPrimary: true }];
    await sendQuickPick();
    await waitFor(() => expect(mocks.saveChartData).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).toHaveBeenCalledWith({ diagnosis: [{ ...STREP, isPrimary: false }] });
  });

  it('is not added again when the visit already has it', async () => {
    mocks.chartDiagnoses = [{ ...STREP, isPrimary: true }];
    await sendQuickPick();
    await waitFor(() => expect(mocks.orderPrescription).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).not.toHaveBeenCalled();
  });
});

describe('Order prescription form: height and weight', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartDiagnoses = [STREP];
    mocks.weight = { kg: 28.12, takenAt: '2026-10-08T14:00:00Z', thisVisit: false };
    mocks.height = { cm: 131.5, takenAt: '2026-10-08T14:00:00Z' };
    mocks.orderPrescription.mockResolvedValue({});
  });

  it('go with the order from the vitals, each with the date measured, and no written date', async () => {
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      height: { value: 131.5, unit: 'cm', measuredDate: '2026-10-08' },
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    });
    expect(mocks.orderPrescription.mock.calls[0][0]).not.toHaveProperty('writtenDate');
  });

  it('send only the one the vitals have', async () => {
    mocks.height = undefined;
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    });
  });

  // Decision 7: a weight typed in the dose calculator only works out the dose; the vitals' goes out.
  const typeWeight = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await user.click(screen.getByRole('button', { name: 'Dose calculator' }));
    const weight = within(screen.getByRole('dialog', { name: 'Dose calculator' })).getByRole('spinbutton', {
      name: 'weight',
    });
    await user.clear(weight);
    await user.type(weight, '30');
    await user.keyboard('{Escape}');
  };

  it('send the vitals’ weight, not one typed in the dose calculator', async () => {
    await sendQuickPick(typeWeight);
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      height: { value: 131.5, unit: 'cm', measuredDate: '2026-10-08' },
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    });
  });

  it('send no weight when only the dose calculator has one', async () => {
    mocks.weight = undefined;
    await sendQuickPick(typeWeight);
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      height: { value: 131.5, unit: 'cm', measuredDate: '2026-10-08' },
    });
  });

  it('are left out when the vitals have none', async () => {
    mocks.weight = undefined;
    mocks.height = undefined;
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0]).not.toHaveProperty('vitals');
  });
});

describe('Order prescription form: allergies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartDiagnoses = [STREP];
    mocks.orderPrescription.mockResolvedValue({});
  });

  it('go with the order', async () => {
    mocks.allergies = [{ name: 'Penicillins', adverseEvent: 'Allergy to substance', source: 'Clinician' }];
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0].allergies).toEqual(mocks.allergies);
    mocks.allergies = undefined;
  });

  it('are left out when the patient has none', async () => {
    await sendQuickPick();
    expect(mocks.orderPrescription.mock.calls[0][0]).not.toHaveProperty('allergies');
  });
});

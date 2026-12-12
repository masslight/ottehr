import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
const AMOXICILLIN = {
  name: 'Amoxicillin',
  strengths: [detailed({ strength: '400 mg/5ml Susp', ndcs: ['00093416173'] })],
};

const mocks = vi.hoisted(() => ({
  orderPrescription: vi.fn(),
  saveChartData: vi.fn(),
  setPartialChartData: vi.fn(),
  chartDiagnoses: [] as { code: string; display: string; isPrimary?: boolean }[],
  weight: undefined as { kg: number; takenAt?: string } | undefined,
  height: undefined as { cm: number; takenAt?: string } | undefined,
  allergies: undefined as { name: string; adverseEvent: 'Allergy to substance'; source: 'Clinician' }[] | undefined,
  failed: undefined as string | undefined,
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: undefined }) }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ profileResource: { id: 'practitioner-1' }, hasRole: () => false }),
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
}));
vi.mock('../../src/features/visits/shared/hooks/useErxSearch', () => ({
  useSearchMedications: (query: string) => ({
    data: query.trim().length < 2 ? [] : [AMOXICILLIN],
    isFetching: false,
    isError: false,
  }),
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
vi.mock('../../src/features/visits/in-person/components/erx/erxPatientData', async () => {
  const { prescriptionVitals } = await import('../../src/features/visits/in-person/components/erx/prescriptionLines');
  return {
    useErxPatientData: () => ({
      vitals: prescriptionVitals(mocks.height, mocks.weight),
      allergies: mocks.allergies,
      loading: false,
      failed: mocks.failed,
    }),
  };
});
// The ICD-10 search has "strep" typed, and finds strep throat.
vi.mock('../../src/features/admin/patient-education/useIcd10SearchInput', () => ({
  useIcd10SearchInput: () => ({
    inputValue: 'strep',
    setInputValue: () => undefined,
    options: [STREP],
    isFetching: false,
  }),
}));

/** Fills one line, amoxicillin for strep throat, and sends it. */
const sendPrescription = async (): Promise<void> => {
  const user = userEvent.setup();
  render(<OrderPrescriptionForm />);
  await user.click(screen.getByRole('button', { name: /^medication/ }));
  await user.type(screen.getByRole('combobox', { name: 'Medication' }), 'amox');
  await user.click(
    await within(screen.getByRole('listbox', { name: 'Medications' })).findByRole('option', { name: 'Amoxicillin' })
  );
  await user.click(screen.getByRole('button', { name: 'strength (empty)' }));
  await user.click(screen.getByRole('option', { name: '400 mg/5ml Susp' }));
  await user.click(screen.getByRole('button', { name: 'add diagnosis (empty)' }));
  await user.click(screen.getByRole('option', { name: `${STREP.code} - ${STREP.display}` }));
  await user.type(screen.getByRole('spinbutton', { name: 'dose' }), '5');
  await user.click(screen.getByRole('button', { name: 'frequency (empty)' }));
  await user.click(screen.getByRole('option', { name: 'twice daily' }));
  await user.type(screen.getByRole('spinbutton', { name: 'duration' }), '10');
  await user.click(screen.getByRole('button', { name: 'Send Prescription' }));
  await waitFor(() => expect(mocks.orderPrescription).toHaveBeenCalledTimes(1));
};

describe('Order prescription form: the prescription’s diagnosis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartDiagnoses = [];
    mocks.weight = undefined;
    mocks.height = undefined;
    mocks.orderPrescription.mockResolvedValue({});
    mocks.saveChartData.mockResolvedValue({ chartData: { diagnosis: [] } });
  });

  it('goes with the prescription and is added to a visit without it, as its primary diagnosis', async () => {
    await sendPrescription();
    expect(mocks.orderPrescription.mock.calls[0][0]).toMatchObject({
      diagnosisCode: STREP.code,
      diagnosisDescription: STREP.display,
    });
    await waitFor(() => expect(mocks.saveChartData).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).toHaveBeenCalledWith({ diagnosis: [{ ...STREP, isPrimary: true }] });
  });

  it('is added after the visit’s own diagnoses, not as the primary one', async () => {
    mocks.chartDiagnoses = [{ code: 'R50.9', display: 'Fever, unspecified', isPrimary: true }];
    await sendPrescription();
    await waitFor(() => expect(mocks.saveChartData).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).toHaveBeenCalledWith({ diagnosis: [{ ...STREP, isPrimary: false }] });
  });

  it('is not added again when the visit already has it', async () => {
    mocks.chartDiagnoses = [{ ...STREP, isPrimary: true }];
    await sendPrescription();
    await waitFor(() => expect(mocks.orderPrescription).toHaveBeenCalledTimes(1));
    expect(mocks.saveChartData).not.toHaveBeenCalled();
  });
});

describe('Order prescription form: height and weight', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartDiagnoses = [STREP];
    mocks.weight = { kg: 28.12, takenAt: '2026-10-08T14:00:00Z' };
    mocks.height = { cm: 131.5, takenAt: '2026-10-08T14:00:00Z' };
    mocks.orderPrescription.mockResolvedValue({});
  });

  it('go with the order from the vitals, each with the date measured, and no written date', async () => {
    await sendPrescription();
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      height: { value: 131.5, unit: 'cm', measuredDate: '2026-10-08' },
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    });
    expect(mocks.orderPrescription.mock.calls[0][0]).not.toHaveProperty('writtenDate');
  });

  it('send only the one the vitals have', async () => {
    mocks.height = undefined;
    await sendPrescription();
    expect(mocks.orderPrescription.mock.calls[0][0].vitals).toEqual({
      weight: { value: 28.12, unit: 'kg', measuredDate: '2026-10-08' },
    });
  });

  it('are left out when the vitals have none', async () => {
    mocks.weight = undefined;
    mocks.height = undefined;
    await sendPrescription();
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
    await sendPrescription();
    expect(mocks.orderPrescription.mock.calls[0][0].allergies).toEqual(mocks.allergies);
    mocks.allergies = undefined;
  });

  it('are left out when the patient has none', async () => {
    await sendPrescription();
    expect(mocks.orderPrescription.mock.calls[0][0]).not.toHaveProperty('allergies');
  });
});

describe('Order prescription form: allergies or vitals that couldn’t load', () => {
  it('block sending, and say what couldn’t load', () => {
    mocks.failed = "Couldn't load vitals. Reload the page to send.";
    render(<OrderPrescriptionForm />);
    expect(screen.getByText(mocks.failed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send Prescription' })).toBeDisabled();
    mocks.failed = undefined;
  });
});

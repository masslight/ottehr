import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { enqueueSnackbar } from 'notistack';
import { GetErxRequestResponse } from 'utils/lib/types/api/erx.types';
import { PrescriptionAllergy } from 'utils/lib/types/api/order-prescription.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RefillRequestDialog } from '../../src/features/visits/in-person/components/erx/RefillRequestDialog';

const PHARMACY = {
  ncpdpId: '0002026',
  npi: '1234567893',
  name: 'Sample Pharmacy One',
  phone: '5125559999',
  address: '123 Main St, Washington, DC 20001',
};

const mocks = vi.hoisted(() => ({
  getErxRequest: vi.fn(),
  respondToRenewal: vi.fn(),
  respondToChange: vi.fn(),
  orderPrescription: vi.fn(),
  cancelPrescription: vi.fn(),
  completeTask: vi.fn(),
  chartSectionOptions: [] as unknown[],
  height: undefined as { cm: number; takenAt?: string } | undefined,
  allergies: undefined as PrescriptionAllergy[] | undefined,
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/api/api', () => ({
  getErxRequest: mocks.getErxRequest,
  respondToRenewal: mocks.respondToRenewal,
  respondToChange: mocks.respondToChange,
  createPrescriptionQuickPick: vi.fn(),
}));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: undefined }) }));
vi.mock('src/hooks/useAuthToken', () => ({ useAuthToken: () => 'user-token' }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ profileResource: { id: 'practitioner-1' }, hasRole: () => false }),
}));
vi.mock('src/hooks/useMergedQuickPicks', () => ({
  useMergedPrescriptionQuickPicks: () => ({ quickPicks: [], refetch: vi.fn() }),
  useMergedPrescriptionSetQuickPicks: () => ({ quickPicks: [] }),
}));
vi.mock('../../src/features/visits/in-person/hooks/useTasks', () => ({
  GET_TASKS_KEY: 'get-tasks',
  useCompleteErxTask: () => ({ mutateAsync: mocks.completeTask }),
}));
vi.mock('../../src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({ chartData: { diagnosis: [] }, setPartialChartData: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/hooks/useChartSection', () => ({
  useChartSection: (_section: string, options: unknown) => {
    mocks.chartSectionOptions.push(options);
    return { data: { preferredPharmacies: [{ name: PHARMACY.name, primary: true }] }, refetch: vi.fn() };
  },
}));
vi.mock('../../src/features/visits/shared/hooks/useErxPharmacies', () => ({
  usePreferredPharmacy: () => ({ data: PHARMACY }),
  usePharmaciesByNcpdpId: () => [],
}));
vi.mock('../../src/features/visits/shared/hooks/useErxSearch', () => ({
  useSearchMedications: () => ({ data: [], isFetching: false, isError: false }),
}));
// The original visit is signed: the lock doesn't apply to a refill request.
vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: true }),
}));
vi.mock('../../src/features/visits/shared/hooks/useCancelPrescription', () => ({
  useCancelPrescription: () => ({ mutateAsync: mocks.cancelPrescription }),
}));
vi.mock('../../src/features/visits/shared/hooks/useOrderPrescription', () => ({
  useOrderPrescription: () => ({ mutateAsync: mocks.orderPrescription }),
}));
// No visit page: the Tasks page.
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({}),
  useSaveChartData: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/AllergiesContainer', () => ({
  AllergiesContainer: ({ encounterId }: { encounterId?: string }) => <div>Allergies of {encounterId}</div>,
}));
vi.mock('../../src/features/visits/shared/components/review-tab/components/MedicationsContainer', () => ({
  MedicationsContainer: () => null,
}));
vi.mock('../../src/features/visits/in-person/components/erx/useVisitWeight', () => ({
  useVisitWeight: () => undefined,
  useVisitHeight: () => mocks.height,
  useVisitAllergies: () => mocks.allergies,
  useErxSendDataLoading: () => false,
  useErxSendDataFailed: () => undefined,
  useVisitVitalsLoad: () => undefined,
}));
vi.mock('../../src/features/admin/patient-education/useIcd10SearchInput', () => ({
  useIcd10SearchInput: () => ({ inputValue: '', setInputValue: () => undefined, options: [], isFetching: false }),
}));

const PRESCRIPTION: GetErxRequestResponse['prescription'] = {
  resourceId: 'rx-1',
  name: 'Lisinopril 10 mg tablet',
  instructions: 'Take 1 tablet by mouth once daily',
  encounterId: 'encounter-9',
  sent: '2026-09-14T15:00:00.000Z',
  order: {
    ndc: '00093111101',
    medicationDescription: 'Lisinopril 10 mg tablet',
    quantityValue: 30,
    quantityUnit: 'Tablet',
    daysSupply: 30,
    numberOfRefills: 1,
    substitutionAllowed: true,
    diagnosisCode: 'I10',
    diagnosisDescription: 'Essential hypertension',
  },
};
const PATIENT: GetErxRequestResponse['patient'] = {
  resourceType: 'Patient',
  id: 'patient-1',
  name: [{ given: ['Maria'], family: 'Lopez' }],
};
const PHARMACY_REQUEST: GetErxRequestResponse = {
  taskId: 'task-1',
  kind: 'refill',
  pharmacyRequest: {
    renewalTaskId: 'renewal-1',
    pharmacy: { name: 'CVS Pharmacy #7741', ncpdpId: '0000001', npi: '1234567890', phone: '5125550142' },
    medication: {
      description: 'Lisinopril 10 mg tablet',
      ndc: '00093111101',
      quantityValue: 90,
      quantityUnit: 'Tablet',
      sig: 'Take 1 tablet by mouth once daily',
      substitutionAllowed: true,
      requestedRefills: 3,
    },
    received: '2026-10-27T16:12:00.000Z',
    withdrawn: false,
    closed: false,
  },
  prescription: PRESCRIPTION,
  patient: PATIENT,
};

const CHANGE_REQUEST = (
  code: string,
  suggestions: NonNullable<GetErxRequestResponse['pharmacyChangeRequest']>['suggestions']
): GetErxRequestResponse => ({
  taskId: 'task-1',
  kind: 'change',
  pharmacyChangeRequest: {
    changeTaskId: 'change-1',
    pharmacy: { name: 'CVS Pharmacy #7741', ncpdpId: '0000001', npi: '1234567890', phone: '5125550142' },
    code,
    subCodes: [],
    suggestions,
    received: '2026-10-28T14:02:00.000Z',
    withdrawn: false,
    closed: false,
  },
  prescription: PRESCRIPTION,
  patient: PATIENT,
});

const onClose = vi.fn();
const open = async (request: GetErxRequestResponse): Promise<ReturnType<typeof userEvent.setup>> => {
  mocks.getErxRequest.mockResolvedValue(request);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RefillRequestDialog taskId="task-1" onClose={onClose} />
    </QueryClientProvider>
  );
  await screen.findByText(/^Original prescription/);
  return userEvent.setup();
};

describe('Refill request dialog: the order form outside a visit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.chartSectionOptions = [];
    mocks.respondToRenewal.mockResolvedValue({
      taskId: 'renewal-1',
      messageId: 'm',
      responseType: 'Replace',
      status: {},
    });
    mocks.respondToChange.mockResolvedValue({
      taskId: 'change-1',
      messageId: 'm',
      responseType: 'Approved',
      status: {},
    });
    mocks.orderPrescription.mockResolvedValue({});
    mocks.completeTask.mockResolvedValue(undefined);
  });

  it('Change answers the pharmacy with the prescription as the form holds it', async () => {
    const user = await open(PHARMACY_REQUEST);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    // The original's visit, though signed and not the page's.
    expect(screen.getByText('Allergies of encounter-9')).toBeInTheDocument();
    expect(mocks.chartSectionOptions).toContainEqual({ encounterId: 'encounter-9' });
    expect(screen.queryByRole('button', { name: /Add another prescription/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'renewal-1' }));
    expect(mocks.orderPrescription).not.toHaveBeenCalled();
    expect(mocks.respondToRenewal).toHaveBeenCalledWith('user-token', {
      taskId: 'renewal-1',
      decision: 'approve',
      // 3 fills asked: written as 2 refills, sent as 3 fills.
      numberOfRefills: 3,
      changes: {
        medicationDescription: 'Lisinopril 10 mg tablet',
        ndc: '00093111101',
        quantityValue: 90,
        quantityUnit: 'Tablet',
        // Left out by the pharmacy: the original's.
        daysSupply: 30,
        substitutionAllowed: true,
        patientInstructions: 'Take 1 tablet by mouth once daily',
      },
    });
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('Approval sent to CVS Pharmacy #7741', { variant: 'success' })
    );
    // The dialog's toast only, not the order form's too.
    expect(enqueueSnackbar).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('Change sends the vitals the order form sends', async () => {
    mocks.height = { cm: 162, takenAt: '2026-09-14T15:00:00Z' };
    const user = await open(PHARMACY_REQUEST);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.respondToRenewal).toHaveBeenCalled());
    expect(mocks.respondToRenewal.mock.calls[0][1].vitals).toEqual({
      height: { value: 162, unit: 'cm', measuredDate: '2026-09-14' },
    });
    mocks.height = undefined;
  });

  it('Change sends the allergies the order form sends', async () => {
    mocks.allergies = [{ name: 'Penicillins', adverseEvent: 'Allergy to substance', source: 'Clinician' }];
    const user = await open(PHARMACY_REQUEST);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.respondToRenewal).toHaveBeenCalled());
    expect(mocks.respondToRenewal.mock.calls[0][1].allergies).toEqual(mocks.allergies);
    mocks.allergies = undefined;
  });

  it('Change of a compound’s refill request answers with the compound, and no NDC', async () => {
    const user = await open({
      ...PHARMACY_REQUEST,
      pharmacyRequest: {
        ...PHARMACY_REQUEST.pharmacyRequest!,
        medication: {
          description: 'Pain cream',
          compound: {
            description: 'Pain cream',
            dosageForm: 'Cream',
            ingredients: [
              {
                description: 'Ketoprofen Powder',
                ndc: '00000000001',
                amount: { value: 6, unit: 'Gram' },
                sentStrength: { value: '10', form: 'Percentage' },
              },
              { description: 'Compounding cream', ndc: '00000000002', amount: { value: 54, unit: 'Gram' } },
            ],
          },
          quantityValue: 60,
          quantityUnit: 'Gram',
          sig: 'Apply to the affected area three times daily',
          requestedRefills: 1,
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.respondToRenewal).toHaveBeenCalled());
    const { changes } = mocks.respondToRenewal.mock.calls[0][1];
    expect(changes).toMatchObject({
      medicationDescription: 'Pain cream',
      substitutionAllowed: false,
      compound: {
        dosageForm: 'Cream',
        ingredients: [
          {
            description: 'Ketoprofen Powder',
            ndc: '00000000001',
            // The pharmacy's strength goes back with it.
            strength: { value: '10', form: 'Percentage' },
            quantityValue: 6,
            quantityUnit: 'Gram',
          },
          { description: 'Compounding cream', ndc: '00000000002', quantityValue: 54, quantityUnit: 'Gram' },
        ],
      },
    });
    expect(changes).not.toHaveProperty('ndc');
  });

  it('shows the patient’s info once: the dialog’s, also while the order form is open', async () => {
    const user = await open({
      ...PHARMACY_REQUEST,
      patient: { ...PATIENT, telecom: [{ system: 'phone', value: '5125550187' }] },
    });
    expect(screen.getAllByText('Patient Info')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getAllByText('Patient Info')).toHaveLength(1);
    expect(screen.getAllByText('(512) 555-0187')).toHaveLength(1);
  });

  // Review D2-2: the Change form starts from the pharmacy's directions, here the original's amount of another strength.
  it('warns with the Change form, once, when another strength has the original’s amount', async () => {
    const warning = 'Different strength, same amount: 10 mg → 20 mg. Check the dose.';
    const user = await open(
      CHANGE_REQUEST('OS', [
        {
          description: 'Lisinopril 20 mg tablet',
          ndc: '00093111201',
          quantityValue: 30,
          quantityUnit: 'Tablet',
          sig: 'Take 1 tablet by mouth once daily',
        },
      ])
    );
    expect(screen.getAllByText(warning)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getAllByText(warning)).toHaveLength(1);
    expect(screen.getByText('Your answer').parentElement).toContainElement(screen.getByText(warning));
    expect(screen.getByRole('textbox', { name: 'directions' })).toHaveValue('Take 1 tablet by mouth once daily');
  });

  it('Change of a change request starts from the selected suggestion and answers with it', async () => {
    const user = await open(
      CHANGE_REQUEST('T', [
        { description: 'Enalapril 10 mg tablet', ndc: '00093002701', quantityValue: 30, quantityUnit: 'Tablet' },
        {
          description: 'Losartan 50 mg tablet',
          ndc: '00093736598',
          quantityValue: 90,
          quantityUnit: 'Tablet',
          numberOfRefills: 3,
          sig: 'Take 1 tablet by mouth twice daily',
        },
      ])
    );
    await user.click(screen.getByRole('radio', { name: /Losartan/ }));
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'change-1' }));
    expect(mocks.orderPrescription).not.toHaveBeenCalled();
    expect(mocks.respondToChange).toHaveBeenCalledWith('user-token', {
      taskId: 'change-1',
      decision: 'approve',
      requestedMedicationIndex: 1,
      changes: {
        medicationDescription: 'Losartan 50 mg tablet',
        ndc: '00093736598',
        quantityValue: 90,
        quantityUnit: 'Tablet',
        // Left out by the pharmacy: the original's, which the eRx service doesn't count as changes.
        daysSupply: 30,
        substitutionAllowed: true,
        patientInstructions: 'Take 1 tablet by mouth twice daily',
        numberOfRefills: 3,
      },
    });
  });

  it('a clarification, with no suggestion, offers no Approve and starts the order form from the original', async () => {
    const user = await open(CHANGE_REQUEST('S', []));
    expect(screen.getByText('Script clarification.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() => expect(mocks.respondToChange).toHaveBeenCalled());
    expect(mocks.respondToChange.mock.calls[0][1]).toMatchObject({
      taskId: 'change-1',
      requestedMedicationIndex: undefined,
      changes: { ndc: '00093111101', quantityValue: 30, numberOfRefills: 1 },
    });
  });

  // Claim audit r7, flag 2: eRx v4 takes up to 99 fills, and the answer sends the refills plus the first fill.
  it('says under the line that a refill request’s Change takes 98 refills or fewer, and sends nothing', async () => {
    const user = await open(PHARMACY_REQUEST);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.clear(screen.getByRole('spinbutton', { name: 'refills' }));
    await user.type(screen.getByRole('spinbutton', { name: 'refills' }), '99');
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    expect(await screen.findByText('Refills must be 98 or fewer in answer to a refill request.')).toBeInTheDocument();
    expect(mocks.respondToRenewal).not.toHaveBeenCalled();
    expect(enqueueSnackbar).not.toHaveBeenCalled();
  });

  it('shows a failed Change like other send errors, and leaves the task open', async () => {
    mocks.respondToRenewal.mockRejectedValue(new Error('Amoxicillin is no longer available. Pick it again.'));
    const user = await open(PHARMACY_REQUEST);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Send to CVS Pharmacy #7741' }));
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('Amoxicillin is no longer available. Pick it again.', {
        variant: 'error',
      })
    );
    expect(mocks.completeTask).not.toHaveBeenCalled();
  });

  it('answers a patient’s request with a new prescription to the original visit, then completes the task', async () => {
    const user = await open({
      taskId: 'task-1',
      kind: 'refill',
      patientRequest: {
        title: 'Mom called for lisinopril refill',
        note: 'Called; out in 2 days.',
        takenBy: 'Kim Front',
        taken: '2026-10-28T10:00:00.000Z',
      },
      prescription: PRESCRIPTION,
      patient: PATIENT,
    });
    // What staff wrote: the task's title and details.
    expect(screen.getByText('Mom called for lisinopril refill')).toBeInTheDocument();
    expect(screen.getByText('Called; out in 2 days.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'task-1' }));
    expect(mocks.orderPrescription).toHaveBeenCalledWith(
      expect.objectContaining({
        patientId: 'patient-1',
        encounterId: 'encounter-9',
        ndc: '00093111101',
        quantityValue: 30,
        numberOfRefills: 1,
        pharmacyId: PHARMACY.ncpdpId,
        diagnosisCode: 'I10',
      })
    );
    expect(mocks.respondToRenewal).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('Prescription sent to Sample Pharmacy One', { variant: 'success' })
    );
    expect(enqueueSnackbar).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when the patient’s request is on a prescription with no visit, offering no send', async () => {
    await open({
      taskId: 'task-1',
      kind: 'refill',
      patientRequest: { takenBy: 'Kim Front', taken: '2026-10-28T10:00:00.000Z' },
      prescription: { ...PRESCRIPTION, encounterId: undefined },
      patient: PATIENT,
    });
    expect(screen.getByText('This prescription has no visit to send from.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send prescription' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  it('stays sent when the task can’t be completed, with a warning that it is still open', async () => {
    mocks.completeTask.mockRejectedValue(new Error('Task update failed'));
    const user = await open({
      taskId: 'task-1',
      kind: 'refill',
      patientRequest: { takenBy: 'Kim Front', taken: '2026-10-28T10:00:00.000Z' },
      prescription: PRESCRIPTION,
      patient: PATIENT,
    });
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        'Prescription sent to Sample Pharmacy One, but its task couldn’t be closed and is still open on the Tasks page.',
        { variant: 'warning' }
      )
    );
    expect(onClose).toHaveBeenCalled();
  });

  const PATIENT_CHANGE: GetErxRequestResponse = {
    taskId: 'task-1',
    kind: 'change',
    patientRequest: { note: 'Asks for a 90-day supply.', takenBy: 'Kim Front', taken: '2026-10-28T10:00:00.000Z' },
    prescription: { ...PRESCRIPTION, status: 'active', order: { ...PRESCRIPTION.order, patientId: 'patient-1' } },
    patient: PATIENT,
  };

  it('sends nothing for a patient’s change when the original can’t be cancelled, and says why', async () => {
    await open({
      ...PATIENT_CHANGE,
      prescription: { ...PATIENT_CHANGE.prescription, events: [{ code: 'cancelrequested' }] },
    });
    expect(
      screen.getByText("A change isn't available for prescriptions with status Cancel requested.")
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send prescription' })).not.toBeInTheDocument();
    expect(mocks.cancelPrescription).not.toHaveBeenCalled();
    expect(mocks.orderPrescription).not.toHaveBeenCalled();
  });

  // Review item 110: this dialog has no "Send to another pharmacy", so its message names its own action.
  it('names its own action when a patient’s change isn’t available for the original', async () => {
    await open({ ...PATIENT_CHANGE, prescription: { ...PATIENT_CHANGE.prescription, status: 'cancelled' } });
    expect(screen.getByText("A change isn't available for prescriptions with status Cancelled.")).toBeInTheDocument();
    expect(screen.queryByText(/Send to another pharmacy/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send prescription' })).not.toBeInTheDocument();
  });

  // Audit r5 flag 6: the missing visit has its own line, so "A change isn't available…" doesn't repeat it.
  it('says once that a patient’s change has no visit to send from', async () => {
    await open({ ...PATIENT_CHANGE, prescription: { ...PATIENT_CHANGE.prescription, encounterId: undefined } });
    expect(screen.getByText('This prescription has no visit to send from.')).toBeInTheDocument();
    expect(screen.queryByText(/missing visit/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send prescription' })).not.toBeInTheDocument();
  });

  it('still names another field a patient’s change is missing, beside the missing visit', async () => {
    await open({
      ...PATIENT_CHANGE,
      prescription: { ...PATIENT_CHANGE.prescription, encounterId: undefined, instructions: undefined },
    });
    expect(
      screen.getByText("A change isn't available for Lisinopril 10 mg tablet: missing patient instructions.")
    ).toBeInTheDocument();
  });

  // Review item 110: as Send to another pharmacy does after a denied cancel, the new one goes with no cancel, and the
  // dialog warns first that the original stays live at its pharmacy.
  it('warns before a patient’s change that an original whose cancel was denied stays live, and sends with no cancel', async () => {
    const user = await open({
      ...PATIENT_CHANGE,
      prescription: {
        ...PATIENT_CHANGE.prescription,
        pharmacyName: 'CVS Pharmacy #7741',
        events: [
          { code: 'cancelrequested' },
          { code: 'canceldenied', text: 'Cancellation denied by pharmacy: Already dispensed' },
        ],
      },
    });
    expect(
      screen.getByText(
        'Lisinopril 10 mg tablet stays live at CVS Pharmacy #7741: its cancel was denied (Already dispensed).'
      )
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'task-1' }));
    expect(mocks.cancelPrescription).not.toHaveBeenCalled();
    expect(mocks.orderPrescription).toHaveBeenCalledTimes(1);
  });

  // An errored original never reached a pharmacy: it goes again with no cancel and no "stays live" warning.
  it('sends a patient’s change on an errored original with no cancel and no warning', async () => {
    const user = await open({ ...PATIENT_CHANGE, prescription: { ...PATIENT_CHANGE.prescription, status: 'stopped' } });
    expect(screen.queryByText(/stays live/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'task-1' }));
    expect(mocks.cancelPrescription).not.toHaveBeenCalled();
    expect(mocks.orderPrescription).toHaveBeenCalledTimes(1);
  });

  it('answers a patient’s change request with a new prescription, cancelling the original first', async () => {
    const order: string[] = [];
    mocks.cancelPrescription.mockImplementation(async () => order.push('cancel'));
    mocks.orderPrescription.mockImplementation(async () => order.push('order'));
    const user = await open(PATIENT_CHANGE);
    expect(screen.getByText('Change request from Maria Lopez')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalledWith({ taskId: 'task-1', requestId: 'task-1' }));
    expect(mocks.cancelPrescription).toHaveBeenCalledWith({
      medicationRequestId: 'rx-1',
      practitionerId: 'practitioner-1',
      reason: 'Prescription/Therapy change',
    });
    expect(mocks.orderPrescription).toHaveBeenCalledWith(
      expect.objectContaining({ patientId: 'patient-1', encounterId: 'encounter-9', ndc: '00093111101' })
    );
    expect(order).toEqual(['cancel', 'order']);
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('Prescription sent to Sample Pharmacy One', { variant: 'success' })
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('sends the patient’s allergies with a patient’s change: its cancellation and its new prescription', async () => {
    mocks.allergies = [{ name: 'Penicillins', adverseEvent: 'Allergy to substance', source: 'Clinician' }];
    const user = await open(PATIENT_CHANGE);
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() => expect(mocks.completeTask).toHaveBeenCalled());
    expect(mocks.cancelPrescription.mock.calls[0][0].allergies).toEqual(mocks.allergies);
    expect(mocks.orderPrescription.mock.calls[0][0].allergies).toEqual(mocks.allergies);
    mocks.allergies = undefined;
  });

  // Review S2: a patient's change request on another patient's prescription reads as not found on the server
  // (get-erx-request), so the dialog has no prescription to cancel or send again.
  const openFailing = (error: unknown): void => {
    mocks.getErxRequest.mockRejectedValue(error);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RefillRequestDialog taskId="task-1" onClose={onClose} />
      </QueryClientProvider>
    );
  };
  it('cancels and sends nothing when the server finds no prescription of the task’s patient', async () => {
    // The zambda's FHIR_RESOURCE_NOT_FOUND, as the SDK hands it on: its code and its developer message.
    openFailing(
      Object.assign(new Error('The requested MedicationRequest resource could not be found'), {
        code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND,
      })
    );
    expect(await screen.findByText("This request's prescription can't be found.")).toBeInTheDocument();
    expect(screen.queryByText(/resource could not be found/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Original prescription/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send prescription' })).not.toBeInTheDocument();
    expect(mocks.cancelPrescription).not.toHaveBeenCalled();
    expect(mocks.orderPrescription).not.toHaveBeenCalled();
    expect(mocks.completeTask).not.toHaveBeenCalled();
  });

  it('shows another failure’s message as it is', async () => {
    openFailing(new Error('Task task-1 is not a refill or change request'));
    expect(await screen.findByText('Task task-1 is not a refill or change request')).toBeInTheDocument();
  });

  it('sends nothing when the original’s cancellation fails, and leaves the task open', async () => {
    mocks.cancelPrescription.mockRejectedValue(new Error('The prescription was already filled'));
    const user = await open(PATIENT_CHANGE);
    await user.click(screen.getByRole('button', { name: 'Send prescription' }));
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('The prescription was already filled', { variant: 'error' })
    );
    expect(mocks.orderPrescription).not.toHaveBeenCalled();
    expect(mocks.completeTask).not.toHaveBeenCalled();
  });
});

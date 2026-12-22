import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import {
  NOTE_TYPE,
  NoteDTO,
  PrescribedMedicationDTO,
  ProcedureDTO,
} from 'utils/lib/types/api/chart-data/chart-data.types';
import { GetChartDataResponse } from 'utils/lib/types/api/chart-data/get-chart-data.types';
import { ExtendedMedicationDataForResponse } from 'utils/lib/types/api/medication-administration.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressNoteDetails } from '../../src/features/visits/in-person/components/progress-note/ProgressNoteDetails';
import { emptyVisitNote } from './helpers/emptyVisitNote';

// Mock all the hooks and dependencies
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/stores/tracking-board/tracking-board.queries', () => ({
  useSignAppointmentMutation: vi.fn(),
}));

vi.mock('../../src/hooks/useEvolveUser', () => ({
  default: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: vi.fn(),
  };
});

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehr: undefined }),
}));

vi.mock('../../src/features/visits/shared/hooks/useVisitNote', () => ({
  useVisitNote: vi.fn(),
}));

vi.mock('../../src/features/visits/in-person/hooks/useMedicationOperations', () => ({
  useMedicationAPI: vi.fn(),
}));

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useGetImmunizationOrders: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/hooks/usePatientInstructionsVisibility', () => ({
  usePatientInstructionsVisibility: vi.fn(),
}));

// The vitals summary is now always rendered on the note and fetches via react-query.
vi.mock('../../src/features/visits/shared/components/vitals/hooks/useGetVitals', () => ({
  useGetVitals: () => ({ data: undefined }),
}));

// The nursing orders summary fetches through the zambda API client.
vi.mock('../../src/features/nursing-orders/components/orders/useNursingOrders', () => ({
  useGetNursingOrders: () => ({ nursingOrders: [], loading: false, error: null, fetchNursingOrders: vi.fn() }),
}));

// Mock components to avoid complex rendering
vi.mock('../../src/features/visits/shared/components/review-tab/components/AllergiesContainer', () => ({
  AllergiesContainer: ({ notes }: { notes: any[] }) => (
    <div data-testid="allergies-container">{notes?.length > 0 ? `Allergies: ${notes.length}` : 'No allergies'}</div>
  ),
}));

vi.mock('../../src/features/visits/shared/components/review-tab/components/MedicationsContainer', () => ({
  MedicationsContainer: ({ notes }: { notes: any[] }) => (
    <div data-testid="medications-container">
      {notes?.length > 0 ? `Medications: ${notes.length}` : 'No medications'}
    </div>
  ),
}));

vi.mock('../../src/features/visits/shared/components/review-tab/components/MedicalConditionsContainer', () => ({
  MedicalConditionsContainer: ({ notes }: { notes: any[] }) => (
    <div data-testid="medical-conditions-container">
      {notes?.length > 0 ? `Medical Conditions: ${notes.length}` : 'No medical conditions'}
    </div>
  ),
}));

vi.mock('../../src/features/visits/shared/components/review-tab/components/SurgicalHistoryContainer', () => ({
  SurgicalHistoryContainer: ({ notes }: { notes: any[] }) => (
    <div data-testid="surgical-history-container">
      {notes?.length > 0 ? `Surgical History: ${notes.length}` : 'No surgical history'}
    </div>
  ),
}));

vi.mock('../../src/features/visits/in-person/components/progress-note/HospitalizationContainer', () => ({
  HospitalizationContainer: ({ notes }: { notes: any[] }) => (
    <div data-testid="hospitalization-container">
      {notes?.length > 0 ? `Hospitalization: ${notes.length}` : 'No hospitalization'}
    </div>
  ),
}));

vi.mock('../../src/features/visits/in-person/components/progress-note/InHouseMedicationsContainer', () => ({
  InHouseMedicationsContainer: ({ medications, notes }: { medications: any[]; notes: any[] }) => (
    <div data-testid="inhouse-medications-container">
      {medications?.length > 0 ? `In-house Medications: ${medications.length}` : 'No in-house medications'}
      {notes?.length > 0 ? `, Notes: ${notes.length}` : ''}
    </div>
  ),
}));

vi.mock('../../src/features/visits/in-person/components/ImmunizationContainer', () => ({
  ImmunizationContainer: ({ orders }: { orders: any[] }) => (
    <div data-testid="immunization-container">
      {orders?.length > 0 ? `Immunizations: ${orders.length}` : 'No immunizations'}
    </div>
  ),
}));

vi.mock('../../src/features/visits/shared/components/review-tab/components/ProceduresContainer', () => ({
  ProceduresContainer: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/components/review-tab/components/PatientInstructionsContainer', () => ({
  PatientInstructionsContainer: vi.fn(),
}));

import { useNavigate } from 'react-router-dom';
import { useGetImmunizationOrders } from '../../src/features/visits/in-person/hooks/useImmunization';
import { useMedicationAPI } from '../../src/features/visits/in-person/hooks/useMedicationOperations';
import { PatientInstructionsContainer } from '../../src/features/visits/shared/components/review-tab/components/PatientInstructionsContainer';
import { ProceduresContainer } from '../../src/features/visits/shared/components/review-tab/components/ProceduresContainer';
import { useOystehrAPIClient } from '../../src/features/visits/shared/hooks/useOystehrAPIClient';
import { usePatientInstructionsVisibility } from '../../src/features/visits/shared/hooks/usePatientInstructionsVisibility';
import { useVisitNote } from '../../src/features/visits/shared/hooks/useVisitNote';
import { useAppointmentData } from '../../src/features/visits/shared/stores/appointment/appointment.store';
import { useSignAppointmentMutation } from '../../src/features/visits/shared/stores/tracking-board/tracking-board.queries';
import useEvolveUser from '../../src/hooks/useEvolveUser';

const mockUseAppointmentData = vi.mocked(useAppointmentData);
const mockUseVisitNote = vi.mocked(useVisitNote);

/** The visit note for a chart with the given procedures (the note reads them from the assessment section). */
const noteResult = (chartData: Partial<GetChartDataResponse>): ReturnType<typeof useVisitNote> =>
  ({
    data: emptyVisitNote({
      patientId: chartData.patientId ?? 'patient123',
      assessment: { diagnosis: [], cptCodes: [], procedures: chartData.procedures ?? [] },
    }),
    isLoading: false,
    isFetching: false,
    isFetched: true,
    error: null,
    refetch: vi.fn(),
    encounterId: 'enc1',
  }) as unknown as ReturnType<typeof useVisitNote>;
const mockUseMedicationAPI = vi.mocked(useMedicationAPI);
const mockUseGetImmunizationOrders = vi.mocked(useGetImmunizationOrders);
const mockUseOystehrAPIClient = vi.mocked(useOystehrAPIClient);
const mockUsePatientInstructionsVisibility = vi.mocked(usePatientInstructionsVisibility);
const mockUseNavigate = vi.mocked(useNavigate);
const mockUseEvolveUser = vi.mocked(useEvolveUser);
const mockUseSignAppointmentMutation = vi.mocked(useSignAppointmentMutation);
const mockProceduresContainer = vi.mocked(ProceduresContainer);
const mockPatientInstructionsContainer = vi.mocked(PatientInstructionsContainer);

describe('ProgressNoteDetails - Deleted Items Backend Filtering Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default mocks - ensure all required fields are present
    mockUseAppointmentData.mockReturnValue({
      appointment: { id: 'appt1' } as any,
      encounter: { id: 'enc1' } as any,
      appointmentSetState: vi.fn(),
    } as any);

    mockUseVisitNote.mockReturnValue(noteResult({}));

    mockUseMedicationAPI.mockReturnValue({
      medications: [],
      cancelledMedications: [],
      isLoading: false,
      loadMedications: vi.fn(),
      updateMedication: vi.fn(),
      deleteMedication: vi.fn(),
    } as any);

    mockUseGetImmunizationOrders.mockReturnValue({
      data: { orders: [] },
      isLoading: false,
    } as any);

    mockUseOystehrAPIClient.mockReturnValue({
      apiClient: {} as any,
    } as any);

    mockUsePatientInstructionsVisibility.mockReturnValue({
      visible: true,
      setVisible: vi.fn(),
    } as any);

    mockUseNavigate.mockReturnValue(vi.fn() as any);

    mockUseEvolveUser.mockReturnValue({
      isProvider: true,
      user: {} as any,
    } as any);

    mockUseSignAppointmentMutation.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      isSuccess: false,
    } as any);

    // Mock containers to return null by default
    mockProceduresContainer.mockReturnValue(null);
    mockPatientInstructionsContainer.mockReturnValue(null);
  });

  const renderComponent = (): ReturnType<typeof render> => {
    // The always-rendered vitals summary fetches via react-query.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ProgressNoteDetails />
        </BrowserRouter>
      </QueryClientProvider>
    );
  };

  it('displays active in-house medications (backend already filtered deleted ones)', () => {
    // Backend returns only active medications (deleted ones are already filtered out)
    const medications: ExtendedMedicationDataForResponse[] = [
      {
        id: 'med1',
        status: 'administered',
        medicationName: 'Active Medication',
        providerCreatedTheOrder: 'Dr. Smith',
        providerCreatedTheOrderId: 'prov1',
        dateTimeCreated: '2024-12-20T10:00:00Z',
        patient: 'patient123',
        encounterId: 'encounter123',
        dose: 200,
        route: 'oral',
      },
      {
        id: 'med3',
        status: 'administered',
        medicationName: 'Another Active Medication',
        providerCreatedTheOrder: 'Dr. Jones',
        providerCreatedTheOrderId: 'prov2',
        dateTimeCreated: '2024-12-20T11:00:00Z',
        patient: 'patient123',
        encounterId: 'encounter123',
        dose: 500,
        route: 'oral',
      },
    ];

    mockUseMedicationAPI.mockReturnValue({
      medications,
      cancelledMedications: [],
      isLoading: false,
      loadMedications: vi.fn(),
      updateMedication: vi.fn(),
      deleteMedication: vi.fn(),
    });

    renderComponent();

    // Verify that active medications are displayed
    const inHouseMedicationsContainer = screen.getByTestId('inhouse-medications-container');
    expect(inHouseMedicationsContainer).toHaveTextContent('In-house Medications: 2');
  });

  it('does not show in-house medications section when backend returns empty array', () => {
    // Backend filtered out all deleted medications, returning empty array
    mockUseMedicationAPI.mockReturnValue({
      medications: [],
      cancelledMedications: [],
      isLoading: false,
      loadMedications: vi.fn(),
      updateMedication: vi.fn(),
      deleteMedication: vi.fn(),
    });

    renderComponent();

    // When medications array is empty AND no notes, component should not render at all
    const inHouseMedicationsContainer = screen.queryByTestId('inhouse-medications-container');
    expect(inHouseMedicationsContainer).not.toBeInTheDocument();
  });

  it('displays active procedures (backend already filtered deleted ones)', () => {
    // Backend returns only active/completed procedures (deleted ones are already filtered out)
    const procedures: ProcedureDTO[] = [
      {
        resourceId: 'proc1',
        procedureType: 'Active Procedure',
      },
      {
        resourceId: 'proc3',
        procedureType: 'Another Active Procedure',
      },
    ];

    const chartData: Partial<GetChartDataResponse> = {
      procedures,
      patientId: 'patient123',
    };

    mockUseVisitNote.mockReturnValue(noteResult(chartData));

    mockProceduresContainer.mockReturnValue(<div data-testid="procedures-container">Procedures: 2</div>);

    renderComponent();

    // Verify that ProceduresContainer was called (this means procedures were displayed)
    // The mock implementation already renders a test div, so we just check it was called
    expect(mockProceduresContainer).toHaveBeenCalled();

    // The presence of procedures container in the DOM means procedures were passed
    expect(screen.getByTestId('procedures-container')).toBeInTheDocument();
  });

  it('does not show procedures section when backend returns empty array', () => {
    // Backend filtered out all deleted procedures, returning empty array
    const chartData: Partial<GetChartDataResponse> = {
      procedures: [],
      patientId: 'patient123',
    };

    mockUseVisitNote.mockReturnValue(noteResult(chartData));

    renderComponent();

    // When procedures array is empty, ProceduresContainer should not be called at all
    // due to showProceduresContainer condition in ProgressNoteDetails
    expect(mockProceduresContainer).not.toHaveBeenCalled();
  });

  it('shows procedures section when there are active procedures', () => {
    const procedures: ProcedureDTO[] = [
      {
        resourceId: 'proc1',
        procedureType: 'Active Procedure',
      },
    ];

    const chartData: Partial<GetChartDataResponse> = {
      procedures,
      patientId: 'patient123',
    };

    mockUseVisitNote.mockReturnValue(noteResult(chartData));

    mockProceduresContainer.mockReturnValue(<div data-testid="procedures-container">Procedures: 1</div>);

    renderComponent();

    expect(screen.getByTestId('procedures-container')).toBeInTheDocument();
  });

  it('handles empty procedures array correctly', () => {
    const chartData: Partial<GetChartDataResponse> = {
      procedures: [],
      patientId: 'patient123',
    };

    mockUseVisitNote.mockReturnValue(noteResult(chartData));

    renderComponent();

    // When procedures array is empty, container should not render
    expect(mockProceduresContainer).not.toHaveBeenCalled();
  });

  const prescription = (name: string, status: PrescribedMedicationDTO['status']): PrescribedMedicationDTO => ({
    resourceId: `${name}-id`,
    name,
    instructions: `Take ${name} daily`,
    status,
  });

  const mockPrescriptions = (prescribedMedications: PrescribedMedicationDTO[]): void => {
    const note = emptyVisitNote({ patientId: 'patient123' });
    mockUseVisitNote.mockReturnValue({
      ...noteResult({}),
      data: { ...note, plan: { ...note.plan, prescribedMedications } },
    } as ReturnType<typeof useVisitNote>);
  };

  it('omits cancelled, stopped and entered-in-error eRx prescriptions', () => {
    mockPrescriptions([
      prescription('Amoxicillin 500 mg', 'active'),
      prescription('Ibuprofen 600 mg', 'cancelled'),
      prescription('Prednisone 10 mg', 'stopped'),
      prescription('Cetirizine 10 mg', 'entered-in-error'),
    ]);

    renderComponent();

    expect(screen.getByText('Amoxicillin 500 mg')).toBeInTheDocument();
    expect(screen.queryByText('Ibuprofen 600 mg')).not.toBeInTheDocument();
    expect(screen.queryByText('Prednisone 10 mg')).not.toBeInTheDocument();
    expect(screen.queryByText('Cetirizine 10 mg')).not.toBeInTheDocument();
  });

  it('shows no prescriptions when every eRx prescription was cancelled', () => {
    mockPrescriptions([prescription('Ibuprofen 600 mg', 'cancelled')]);

    renderComponent();

    expect(screen.queryByText('Ibuprofen 600 mg')).not.toBeInTheDocument();
    expect(screen.getByText('No prescriptions')).toBeInTheDocument();
  });

  it('handles undefined procedures correctly', () => {
    const chartData: Partial<GetChartDataResponse> = {
      patientId: 'patient123',
    };

    mockUseVisitNote.mockReturnValue(noteResult(chartData));

    renderComponent();

    // When procedures is undefined, container should not render
    expect(mockProceduresContainer).not.toHaveBeenCalled();
  });

  describe('notes', () => {
    const note = (type: NOTE_TYPE, encounterId: string, resourceId: string): NoteDTO => ({
      type,
      resourceId,
      encounterId,
      patientId: 'patient123',
      text: `${type} note ${resourceId}`,
      authorId: 'prov1',
      authorName: 'Dr. Smith',
    });

    it("shows only this visit's notes, not the ones from the patient's earlier visits", () => {
      // The visit note reads the history-style note types across all of the patient's encounters.
      mockUseVisitNote.mockReturnValue({
        ...noteResult({}),
        data: emptyVisitNote({
          notes: {
            notes: [
              note(NOTE_TYPE.ALLERGY, 'enc1', 'allergy-this-visit'),
              note(NOTE_TYPE.ALLERGY, 'enc-previous', 'allergy-previous-visit'),
              note(NOTE_TYPE.HOSPITALIZATION, 'enc-previous', 'hospitalization-previous-visit'),
              note(NOTE_TYPE.INTAKE_MEDICATION, 'enc1', 'medication-this-visit'),
              note(NOTE_TYPE.INTAKE_MEDICATION, 'enc1', 'medication-this-visit-2'),
              note(NOTE_TYPE.INTAKE_MEDICATION, 'enc-previous', 'medication-previous-visit'),
              note(NOTE_TYPE.MEDICATION, 'enc-previous', 'in-house-medication-previous-visit'),
            ],
          },
        }),
      });

      renderComponent();

      expect(screen.getByTestId('allergies-container')).toHaveTextContent('Allergies: 1');
      expect(screen.getByTestId('medications-container')).toHaveTextContent('Medications: 2');
      expect(screen.getByTestId('hospitalization-container')).toHaveTextContent('No hospitalization');
      // An earlier visit's in-house medication note alone does not bring the section back.
      expect(screen.queryByTestId('inhouse-medications-container')).not.toBeInTheDocument();
    });
  });
});

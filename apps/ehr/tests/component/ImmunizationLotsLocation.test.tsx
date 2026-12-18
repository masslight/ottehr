import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Appointment, Encounter, FhirResource, Location } from 'fhir/r4b';
import { FC, ReactElement, ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { search, get, execute, clients } = vi.hoisted(() => {
  const search = vi.fn();
  const get = vi.fn();
  const execute = vi.fn();
  return {
    search,
    get,
    execute,
    clients: { oystehr: { fhir: { search, get } }, oystehrZambda: { zambda: { execute } } },
  };
});

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => false, profile: 'Practitioner/prov-1', userName: 'Dr. Test' }),
}));
vi.mock('src/hooks/useGetPatient', () => ({ useGetPatientAccount: () => ({ data: undefined, isError: false }) }));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => ({}) }));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ isAppointmentReadOnly: false }),
}));
vi.mock('src/hooks/useMergedQuickPicks', () => ({
  useMergedImmunizationQuickPicks: () => ({ quickPicks: [], loading: false }),
}));
vi.mock('src/components/AccordionCard', () => ({ AccordionCard: ({ children }: any) => <div>{children}</div> }));
vi.mock('src/components/BaseBreadcrumbs', () => ({ BaseBreadcrumbs: () => <div /> }));
vi.mock('src/features/immunization/components/OrderHistoryTable', () => ({ OrderHistoryTable: () => <div /> }));
vi.mock('src/features/immunization/components/ImmunizationNotes', () => ({ ImmunizationNotes: () => <div /> }));
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { VaccineDetailsCardList } from '../../src/features/immunization/components/VaccineDetailsCardList';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { useAppointmentData } from '../../src/features/visits/shared/stores/appointment/appointment.store';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

const officeLocation = (id: string): Location => ({ resourceType: 'Location', id, status: 'active', name: id });
const at = (locationId: string): Encounter['location'] => [{ location: { reference: `Location/${locationId}` } }];
const APPOINTMENT: Appointment = {
  resourceType: 'Appointment',
  id: 'appt-1',
  status: 'arrived',
  participant: [
    { status: 'accepted', actor: { reference: 'Patient/pat-1' } },
    { status: 'accepted', actor: { reference: 'Location/loc-visit' } },
  ],
};
const VISIT: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-visit',
  status: 'in-progress',
  class: { code: 'AMB' },
  appointment: [{ reference: 'Appointment/appt-1' }],
  location: at('loc-visit'),
};
const FOLLOW_UP: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-follow-up',
  status: 'in-progress',
  class: { code: 'AMB' },
  partOf: { reference: 'Encounter/enc-visit' },
  location: at('loc-follow-up'),
};
const BUNDLE: FhirResource[] = [
  APPOINTMENT,
  { resourceType: 'Patient', id: 'pat-1' },
  officeLocation('loc-visit'),
  officeLocation('loc-follow-up'),
  VISIT,
  FOLLOW_UP,
];

const TDAP = { id: '115', name: 'Tdap', catalogId: 'catalog-115' };
const lot = (locationId: string, lotNumber: string): InventoryLot => ({
  id: `lot-at-${locationId}`,
  catalogMedicationId: TDAP.catalogId,
  locationId,
  lotNumber,
  expirationDate: '2099-01-31',
  fundingSource: 'private',
  onHand: 5,
  unit: 'dose',
  status: 'active',
});
const STOCK = [lot('loc-visit', 'VISIT-LOT'), lot('loc-follow-up', 'FOLLOW-UP-LOT')];

const ENCOUNTERS = [
  { encounterId: 'enc-visit', query: '', lotNumber: 'VISIT-LOT' },
  { encounterId: 'enc-follow-up', query: '?encounterId=enc-follow-up', lotNumber: 'FOLLOW-UP-LOT' },
];

const LoadedVisit: FC<{ encounterId: string; children: ReactNode }> = ({ encounterId, children }) => (
  <>{useAppointmentData().encounter.id === encounterId && children}</>
);

const open = (page: ReactElement, encounterId: string, query: string): void => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/in-person/appt-1/immunization${query}`]}>
        <Routes>
          <Route path="/in-person/:id/*" element={<LoadedVisit encounterId={encounterId}>{page}</LoadedVisit>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

const offeredLots = async (): Promise<(string | null)[]> => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /lot number/i }));
  return within(await screen.findByRole('listbox', { name: 'Lots on hand' }))
    .getAllByRole('option')
    .map((option) => option.textContent);
};

describe("the lots on hand are those of the selected encounter's location", () => {
  beforeEach(() => {
    search.mockResolvedValue({ unbundle: () => [...BUNDLE] });
    get.mockResolvedValue(VISIT);
    execute.mockImplementation(async ({ id, ...input }: any) => {
      if (id === 'get-medication-inventory') {
        return { output: { lots: STOCK.filter(({ locationId }) => locationId === input.locationId) } };
      }
      if (id === 'get-immunization-orders') {
        const order = {
          id: `order-of-${input.encounterIds?.[0]}`,
          status: 'pending',
          encounterId: input.encounterIds?.[0],
          details: { medication: TDAP, dose: '0.5', units: 'ml', orderedProvider: { id: 'prov-1', name: 'Dr. Test' } },
        };
        return { output: { orders: input.encounterIds ? [order] : [] } };
      }
      return { output: [] };
    });
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it.each(ENCOUNTERS)('on a new order of $encounterId', async ({ encounterId, query, lotNumber }) => {
    useImmunizationOrderStore.getState().setDraft(encounterId, { medication: TDAP });
    open(<ImmunizationOrderCreateEdit />, encounterId, query);
    await userEvent.click(await screen.findByTestId(dataTestIds.orderVaccinePage.administrationToggle));

    expect(await offeredLots()).toEqual([expect.stringContaining(lotNumber)]);
  });

  it.each(ENCOUNTERS)('on the details of an order of $encounterId', async ({ encounterId, query, lotNumber }) => {
    open(<VaccineDetailsCardList />, encounterId, query);

    expect(await offeredLots()).toEqual([expect.stringContaining(lotNumber)]);
  });
});

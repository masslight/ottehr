import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { FC } from 'react';
import { MemoryRouter, NavigateFunction, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { execute, clients } = vi.hoisted(() => {
  const execute = vi.fn();
  return { execute, clients: { oystehr: {}, oystehrZambda: { zambda: { execute } } } };
});
const followUp = vi.hoisted(() => ({ selected: false }));
const QUICK_PICK = vi.hoisted(() => ({
  id: 'qp-1',
  name: 'Adult booster',
  vaccine: { id: '115', name: 'Tdap' },
  dose: '0.5',
  units: 'ml',
}));

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => false, profile: 'Practitioner/prov-1', userName: 'Dr. Test' }),
}));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => ({ visitType: 'follow-up', isAppointmentReadOnly: false }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', async () => {
  const { useParams } = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    useAppointmentData: () => {
      const { id } = useParams();
      const encounter = {
        id: followUp.selected ? `enc-${id}-follow-up` : `enc-${id}`,
        participant: [
          {
            type: [
              { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND' }] },
            ],
            individual: { reference: 'Practitioner/prov-1' },
          },
        ],
      };
      return { encounter, resources: { encounter, patient: { id: `pat-${id}` }, location: { id: 'loc-1' } } };
    },
  };
});
vi.mock('src/features/visits/shared/components/templates/useListTemplates', () => ({
  useListTemplates: () => ({ templates: [] }),
}));
vi.mock('src/hooks/useMergedQuickPicks', () => {
  const none = (): object => ({ quickPicks: [], loading: false });
  return {
    useMergedAllergyQuickPicks: none,
    useMergedMedicalConditionQuickPicks: none,
    useMergedMedicationHistoryQuickPicks: none,
    useMergedInHouseMedicationQuickPicks: none,
    useMergedProcedureQuickPicks: none,
    useMergedRadiologyQuickPicks: none,
    useMergedDmeQuickPicks: none,
    useMergedImmunizationQuickPicks: () => ({ quickPicks: [QUICK_PICK], loading: false }),
  };
});
vi.mock('src/components/AccordionCard', () => ({ AccordionCard: ({ children }: any) => <div>{children}</div> }));
vi.mock('src/components/BaseBreadcrumbs', () => ({ BaseBreadcrumbs: () => <div /> }));
vi.mock('src/features/immunization/components/OrderHistoryTable', () => ({ OrderHistoryTable: () => <div /> }));
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));
vi.mock('src/components/input/CptCodesInput', () => ({ CptCodesInput: () => <div /> }));

import { dataTestIds } from '../../src/constants/data-test-ids';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { useGlobalQuickPicks } from '../../src/hooks/useGlobalQuickPicks';
import { useCommandPaletteStore } from '../../src/state/command-palette.store';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

const catalogVaccine = (cvx: string, name: string): object => ({
  resourceType: 'Medication',
  id: `catalog-${cvx}`,
  status: 'active',
  identifier: [
    { system: 'virtual-medication-type', value: 'virtual-vaccine-inventory' },
    { system: 'virtual-medication-identifier-name-system', value: name },
  ],
  code: { coding: [{ system: 'http://hl7.org/fhir/sid/cvx', code: cvx }] },
});
const CATALOG = [catalogVaccine('115', 'Tdap'), catalogVaccine('03', 'MMR')];
const SAVED_MMR_ORDER = {
  id: 'order-1',
  status: 'pending',
  details: {
    medication: { id: '03', name: 'MMR', catalogId: 'catalog-03' },
    dose: '0.7',
    units: 'ml',
    orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
    orderedDateTime: '2026-11-09T10:00:00Z',
  },
  administrationDetails: { cptCodes: [], lot: 'MMR-LOT-9', expDate: '2027-03-31', ndc: '00006-4681-00', mvx: 'MSD' },
};
const SAVED_TDAP_ORDER = {
  id: 'order-2',
  status: 'pending',
  details: {
    medication: { id: '115', name: 'Tdap', catalogId: 'catalog-115' },
    dose: '0.7',
    units: 'ml',
    orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
    orderedDateTime: '2026-11-09T10:00:00Z',
    manufacturer: 'GlaxoSmithKline',
  },
  administrationDetails: { cptCodes: [], lot: 'TDAP-LOT-7', expDate: '2027-05-31', ndc: '58160-0842-11', mvx: 'SKB' },
};

let catalogRequests: { load: () => void; fail: () => void }[];
let navigate: NavigateFunction;

const InPersonVisit: FC = () => {
  navigate = useNavigate();
  useGlobalQuickPicks();
  return (
    <Routes>
      <Route path="immunization/mar" element={<div />} />
      <Route path="immunization/order" element={<ImmunizationOrderCreateEdit />} />
      <Route path="immunization/order/:orderId" element={<ImmunizationOrderCreateEdit />} />
    </Routes>
  );
};

const openApp = (path: string): void => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/in-person/:id/*" element={<InPersonVisit />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};
const goTo = (path: string): void => act(() => navigate(path));
const settle = async (): Promise<void> => {
  for (let i = 0; i < 15; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
};
const choosePickInPalette = (): void => {
  const item = useCommandPaletteStore
    .getState()
    .sources['global-quick-picks'].items.find(({ id }) => id === 'global-immunization-qp-1');
  act(() => item!.onSelect());
};
const pendingPick = (): unknown => useCommandPaletteStore.getState().pendingQuickPick;
const heading = (): string | null => screen.getByRole('heading', { level: 1 }).textContent;
const vaccine = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.vaccine);
const dose = (): HTMLElement => screen.getByTestId(dataTestIds.orderVaccinePage.dose);
const administrationSummary = (): HTMLElement | null =>
  screen.queryByTestId(dataTestIds.orderVaccinePage.administrationSummary);

describe('ImmunizationOrderCreateEdit — a quick pick chosen in the command palette', () => {
  beforeEach(() => {
    catalogRequests = [];
    execute.mockImplementation(({ id }: { id: string }) => {
      if (id === 'get-immunization-orders') {
        return Promise.resolve({ output: { orders: [SAVED_MMR_ORDER, SAVED_TDAP_ORDER] } });
      }
      if (id !== 'get-in-house-medications') return Promise.resolve({ output: {} });
      return new Promise((resolve, reject) => {
        catalogRequests.push({
          load: () => resolve({ output: CATALOG }),
          fail: () => reject(new Error('catalog request failed')),
        });
      });
    });
    useCommandPaletteStore.setState({ sources: {}, pendingQuickPick: null });
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
    followUp.selected = false;
  });

  it('waits for the catalog and fills the order of the same visit', async () => {
    openApp('/in-person/appt-A/immunization/mar');
    choosePickInPalette();
    await settle();
    expect(vaccine()).not.toHaveTextContent('Tdap');

    catalogRequests[0].load();

    await waitFor(() => expect(vaccine()).toHaveTextContent('Tdap'));
    expect(dose()).toHaveValue(0.5);
    expect(pendingPick()).toBeNull();
  });

  it.each(['is still loading', 'has failed'])(
    "is not applied to the next patient's order when the user leaves while the catalog %s",
    async (catalogState) => {
      openApp('/in-person/appt-A/immunization/mar');
      choosePickInPalette();
      await settle();
      if (catalogState === 'has failed') catalogRequests[0].fail();
      await settle();
      expect(pendingPick()).not.toBeNull();

      goTo('/in-person/appt-B/immunization/mar');
      goTo('/in-person/appt-B/immunization/order');
      await settle();
      catalogRequests.at(-1)!.load();
      await settle();

      expect(heading()).toBe('Order Immunization');
      expect(vaccine()).not.toHaveTextContent('Tdap');
      expect(dose()).toHaveValue(null);
      expect(useImmunizationOrderStore.getState().hasDraft('enc-appt-B')).toBe(false);
      expect(pendingPick()).toBeNull();
    }
  );

  it.each(['is still loading', 'has failed'])(
    'is not applied to the order of a follow-up encounter the user switches to while the catalog %s',
    async (catalogState) => {
      openApp('/in-person/appt-A/immunization/mar');
      choosePickInPalette();
      await settle();
      if (catalogState === 'has failed') catalogRequests[0].fail();
      await settle();
      expect(pendingPick()).not.toBeNull();

      followUp.selected = true;
      goTo('/in-person/appt-A/immunization/mar');
      goTo('/in-person/appt-A/immunization/order');
      await settle();
      catalogRequests.at(-1)!.load();
      await settle();

      expect(heading()).toBe('Order Immunization');
      expect(vaccine()).not.toHaveTextContent('Tdap');
      expect(dose()).toHaveValue(null);
      expect(useImmunizationOrderStore.getState().hasDraft('enc-appt-A-follow-up')).toBe(false);
      expect(pendingPick()).toBeNull();
    }
  );

  it.each(['appt-A', 'appt-B'])('does not change a saved order opened for editing in visit %s', async (visit) => {
    openApp('/in-person/appt-A/immunization/mar');
    choosePickInPalette();
    await settle();

    goTo(`/in-person/${visit}/immunization/mar`);
    goTo(`/in-person/${visit}/immunization/order/order-1`);
    await settle();
    catalogRequests.at(-1)!.load();
    await settle();

    expect(heading()).toBe('Edit Immunization Order');
    expect(vaccine()).toHaveTextContent('MMR');
    expect(dose()).toHaveValue(0.7);
  });

  it("opens a new order and fills it, without the saved order's lot, when chosen while editing a saved order", async () => {
    openApp('/in-person/appt-A/immunization/order/order-1');
    catalogRequests[0].load();
    await waitFor(() => expect(vaccine()).toHaveTextContent('MMR'));
    expect(administrationSummary()).toHaveTextContent('Lot MMR-LOT-9');

    choosePickInPalette();

    await waitFor(() => expect(vaccine()).toHaveTextContent('Tdap'));
    expect(heading()).toBe('Order Immunization');
    expect(dose()).toHaveValue(0.5);
    expect(administrationSummary()).not.toBeInTheDocument();
    expect(pendingPick()).toBeNull();
  });

  it("opens a new order from the draft, with none of the saved order's lot details, when the quick pick is for the vaccine of the saved order", async () => {
    openApp('/in-person/appt-A/immunization/order/order-2');
    catalogRequests[0].load();
    await waitFor(() => expect(dose()).toHaveValue(0.7));
    expect(vaccine()).toHaveTextContent('Tdap');
    expect(administrationSummary()).toHaveTextContent('Lot TDAP-LOT-7');

    choosePickInPalette();

    await waitFor(() => expect(dose()).toHaveValue(0.5));
    expect(heading()).toBe('Order Immunization');
    expect(vaccine()).toHaveTextContent('Tdap');
    expect(administrationSummary()).not.toBeInTheDocument();
    await waitFor(() =>
      expect(useImmunizationOrderStore.getState().getDraft('enc-appt-A')).toMatchObject({
        administrationDetails: { lot: '', expDate: '', ndc: '', mvx: '' },
      })
    );
    const draft = useImmunizationOrderStore.getState().getDraft('enc-appt-A');
    expect(draft.manufacturer).toBeUndefined();
    expect(draft.orderedProvider).toBeUndefined();
    expect(pendingPick()).toBeNull();
  });
});

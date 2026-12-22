import { act, render, screen, waitFor } from '@testing-library/react';
import { MedicationData } from 'utils/lib/types/api/medication-administration.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EditableMedicationCard } from '../../src/features/visits/in-person/components/medication-administration/medication-editable-card/EditableMedicationCard';
import { useInHouseMedicationOrderStore } from '../../src/state/draft-data.store';

type CardViewProps = {
  localValues: Partial<MedicationData>;
  onFieldValueChange: (field: keyof MedicationData, value: unknown) => void;
};

const { renderedViews } = vi.hoisted(() => ({ renderedViews: [] as CardViewProps[] }));

vi.mock(
  '../../src/features/visits/in-person/components/medication-administration/medication-editable-card/MedicationCardView',
  () => ({
    MedicationCardView: (props: CardViewProps) => {
      renderedViews.push(props);
      return <div data-testid="ordered-by">{props.localValues.providerId ?? ''}</div>;
    },
  })
);
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual('react-router-dom')),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'appointment-1' }),
}));
vi.mock('src/api/api', () => ({
  getInHouseMedicationQuickPicks: vi.fn(),
  createInHouseMedicationQuickPick: vi.fn(),
  updateInHouseMedicationQuickPick: vi.fn(),
}));
vi.mock('../../src/features/admin/inventory/inventory.queries', () => ({
  useInventoryLotsOnHand: () => ({ data: [] }),
}));
vi.mock('../../src/features/visits/in-person/hooks/useMedicationHistory', () => ({
  useMedicationHistory: () => ({ isLoading: false, medicationHistory: [], refetchHistory: vi.fn() }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({
    mappedData: {},
    resources: { encounter: { id: 'enc-ordered-by' }, location: { id: 'loc-a', name: 'Main Street' } },
  }),
}));
vi.mock('../../src/features/visits/shared/hooks/useAssignedProvider', () => ({
  useAssignedProvider: () => ({ isAssignedProviderStale: false }),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehr: {}, oystehrZambda: {} }) }));
vi.mock('../../src/hooks/useEvolveUser', () => ({ default: () => ({ hasRole: () => false }) }));
vi.mock('../../src/hooks/useMergedQuickPicks', () => ({
  sortQuickPicks: () => 0,
  useMergedInHouseMedicationQuickPicks: () => ({ quickPicks: [], loading: false, refetch: vi.fn() }),
}));
vi.mock('../../src/hooks/usePendingQuickPick', () => ({ usePendingQuickPick: vi.fn() }));
vi.mock('../../src/features/visits/in-person/hooks/useGetFieldOptions', () => ({
  useFieldsSelectsOptions: () =>
    new Proxy(
      {
        providerId: {
          options: [{ value: 'prov-default', label: 'Dr Default' }],
          status: 'loaded',
          defaultOption: { value: 'prov-default', label: 'Dr Default' },
        },
      },
      {
        get: (target, prop) =>
          prop in target
            ? (target as Record<string | symbol, unknown>)[prop]
            : { options: [], defaultOption: undefined },
      }
    ),
}));
vi.mock('../../src/features/visits/in-person/hooks/useMedicationManagement', () => ({
  useMedicationManagement: () => ({
    updateMedication: vi.fn(),
    getMedicationFieldValue: (medication: Record<string, unknown> | undefined, field: string) =>
      medication?.[field] ?? '',
    getIsMedicationEditable: () => true,
    deleteMedication: vi.fn(),
  }),
}));

describe('EditableMedicationCard - the default Ordered by of a new order', () => {
  beforeEach(() => {
    renderedViews.length = 0;
    useInHouseMedicationOrderStore.setState({ draftsByEncounterId: {} });
  });

  it('survives a field change made through a callback from before the default was filled in', async () => {
    render(<EditableMedicationCard type="order-new" />);
    await waitFor(() => expect(screen.getByTestId('ordered-by')).toHaveTextContent('prov-default'));
    const changeFieldFromFirstRender = renderedViews[0].onFieldValueChange;

    act(() => changeFieldFromFirstRender('route', 'route-1'));

    expect(screen.getByTestId('ordered-by')).toHaveTextContent('prov-default');
    expect(renderedViews.at(-1)?.localValues).toMatchObject({ route: 'route-1', providerId: 'prov-default' });
  });

  it('is saved to the draft along with a field changed through a callback from before the default was filled in', async () => {
    render(<EditableMedicationCard type="order-new" />);
    await waitFor(() => expect(screen.getByTestId('ordered-by')).toHaveTextContent('prov-default'));
    const changeFieldFromFirstRender = renderedViews[0].onFieldValueChange;

    act(() => changeFieldFromFirstRender('route', 'route-1'));

    expect(useInHouseMedicationOrderStore.getState().getDraft('enc-ordered-by')).toMatchObject({
      route: 'route-1',
      providerId: 'prov-default',
    });
  });
});

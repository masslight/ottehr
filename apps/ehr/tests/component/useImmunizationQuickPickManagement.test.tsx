import { act, renderHook } from '@testing-library/react';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createImmunizationQuickPick, updateImmunizationQuickPick, getImmunizationQuickPicks } = vi.hoisted(() => ({
  createImmunizationQuickPick: vi.fn(),
  updateImmunizationQuickPick: vi.fn(),
  getImmunizationQuickPicks: vi.fn(),
}));

const mockedQuickPicks = [{ id: 'qp-1', name: 'Alpha vaccine' }] as any[];
const oystehrZambda = { config: { accessToken: 'token' } };

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

vi.mock('../../src/api/api', () => ({
  createImmunizationQuickPick,
  updateImmunizationQuickPick,
  getImmunizationQuickPicks,
}));

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehrZambda }),
}));

vi.mock('../../src/hooks/useMergedQuickPicks', () => ({
  sortQuickPicks: (a: any, b: any) => (a.name ?? '').localeCompare(b.name ?? ''),
  useMergedImmunizationQuickPicks: () => ({
    quickPicks: mockedQuickPicks,
    loading: true,
    refetch: vi.fn(),
  }),
}));

import {
  emptyImmunizationForm,
  ImmunizationFormValues,
} from '../../src/features/immunization/components/immunizationForm';
import { useImmunizationQuickPickManagement } from '../../src/features/immunization/hooks/useImmunizationQuickPickManagement';

const FORM: ImmunizationFormValues = {
  details: {
    medication: { id: '115', name: 'Tdap', catalogId: 'catalog-115' },
    dose: '0.5',
    units: 'ml',
    route: '78421000',
    location: { code: '368208006', name: 'Left Deltoid' },
    manufacturer: 'Merck and Co., Inc.',
    instructions: 'After consent',
    orderedProvider: { id: 'prov-1', name: 'Dr. Test' },
  },
  administrationDetails: {
    lot: 'L-42',
    expDate: '2027-01-31',
    mvx: 'MSD',
    ndc: '00006-4681-00',
    cptCodes: [{ code: '90715', display: 'Tdap' }],
  },
};

describe('useImmunizationQuickPickManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getImmunizationQuickPicks.mockResolvedValue({ quickPicks: [] });
    createImmunizationQuickPick.mockResolvedValue({});
    updateImmunizationQuickPick.mockResolvedValue({});
  });

  it('returns the merged quick pick loading state', () => {
    const { result } = renderHook(() => useImmunizationQuickPickManagement({ getValues: emptyImmunizationForm }));

    expect(result.current.mergedQuickPicks).toEqual(mockedQuickPicks);
    expect(result.current.mergedQuickPicksLoading).toBe(true);
  });

  it('names a new quick pick after the order, and saves the order part with the vaccine CVX and the CPT codes', async () => {
    const { result } = renderHook(() => useImmunizationQuickPickManagement({ getValues: () => FORM }));

    await act(() => result.current.openQuickPickDialog());
    expect(result.current.quickPickDialogOpen).toBe(true);
    // the lot and its expiration date are not part of a quick pick, so they are not part of its name either
    expect(result.current.quickPickName).toBe('Tdap | 0.5 | ml | Intramuscular route | Left Deltoid');

    await act(() => result.current.onSaveAsQuickPick());

    expect(createImmunizationQuickPick).toHaveBeenCalledWith(oystehrZambda, {
      quickPick: {
        name: 'Tdap | 0.5 | ml | Intramuscular route | Left Deltoid',
        // by its CVX code alone, whatever catalog vaccine the form holds
        vaccine: { id: '115', name: 'Tdap' },
        dose: '0.5',
        units: 'ml',
        route: '78421000',
        location: { code: '368208006', name: 'Left Deltoid' },
        instructions: 'After consent',
        cvx: '115',
        cptCodes: [{ code: '90715', display: 'Tdap' }],
      },
    });
    expect(result.current.quickPickDialogOpen).toBe(false);
  });

  it('overwrites the quick pick it is asked to replace', async () => {
    const { result } = renderHook(() => useImmunizationQuickPickManagement({ getValues: () => FORM }));

    await act(() => result.current.openQuickPickDialog());
    await act(() => result.current.onSaveAsQuickPick('qp-1'));

    expect(updateImmunizationQuickPick).toHaveBeenCalledWith(
      oystehrZambda,
      'qp-1',
      expect.objectContaining({ vaccine: { id: '115', name: 'Tdap' }, cvx: '115' })
    );
    expect(createImmunizationQuickPick).not.toHaveBeenCalled();
  });

  it('saves a quick pick while the expiration date is half-typed: the date is no part of a quick pick', async () => {
    const typing = { ...FORM, unfinishedDates: { expDate: DateTime.invalid('a part is empty') } };
    const { result } = renderHook(() => useImmunizationQuickPickManagement({ getValues: () => typing }));

    await act(() => result.current.openQuickPickDialog());

    expect(result.current.quickPickDialogOpen).toBe(true);
    expect(enqueueSnackbar).not.toHaveBeenCalled();
  });
});

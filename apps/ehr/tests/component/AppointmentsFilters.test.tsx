import { render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The filter inputs pull in API clients, FHIR helpers and stores. We only
// exercise the URL <-> localStorage persistence here, so stub them out.
vi.mock('../../src/components/input/LocationSelectInput', () => ({
  LocationSelectInput: () => <div data-testid="location-input" />,
}));
vi.mock('../../src/components/input/EmployeeSelectInput', () => ({
  EmployeeSelectInput: () => <div data-testid="employee-input" />,
}));
vi.mock('../../src/components/input/SelectInput', async () => {
  const { useWatch } = await import('react-hook-form');
  const SelectInput = ({ name }: { name: string }): ReactNode => {
    const value = useWatch({ name });
    return <div data-testid={`select-input-${name}`}>{JSON.stringify(value)}</div>;
  };
  return { SelectInput };
});
vi.mock('../../src/components/input/DateRangeInput', () => ({
  DateRangeInput: () => <div data-testid="date-input" />,
}));
vi.mock('../../src/hooks/useMergedServiceCategories', () => ({
  useMergedServiceCategories: () => [],
}));
import AppointmentsFilters, {
  LOCAL_STORAGE_FILTERS_KEY,
  SESSION_STORAGE_DATE_RANGE_KEY,
} from '../../src/components/AppointmentsFilters';

// Surfaces the current query string so assertions can inspect it.
const SearchProbe = (): ReactNode => {
  const [searchParams] = useSearchParams();
  return <div data-testid="search">{searchParams.toString()}</div>;
};

const renderFilters = (initialEntry = '/visits'): void => {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AppointmentsFilters />
      <SearchProbe />
    </MemoryRouter>
  );
};

const getSearch = (): string => screen.getByTestId('search').textContent ?? '';

describe('AppointmentsFilters persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('seeds default filters when only the tab query param is present', async () => {
    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      const params = new URLSearchParams(getSearch());
      expect(params.get('tab')).toBe('in-office');
      expect(params.get('visitType')).toBeTruthy();
      expect(params.get('dateFrom')).toBeTruthy();
      expect(params.get('dateTo')).toBeTruthy();
    });
  });

  it('restores persisted filters into the URL while preserving the tab param', async () => {
    localStorage.setItem(
      LOCAL_STORAGE_FILTERS_KEY,
      JSON.stringify({ location: [{ id: 'L1' }], visitType: ['in-person-walk-in'], version: 1 })
    );
    sessionStorage.setItem(
      SESSION_STORAGE_DATE_RANGE_KEY,
      JSON.stringify({ dateFrom: '2026-01-01', dateTo: '2026-01-03' })
    );

    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      const params = new URLSearchParams(getSearch());
      // the lingering tab survives...
      expect(params.get('tab')).toBe('in-office');
      // ...and the persisted filters are pushed back into the URL.
      expect(params.get('location')).toBe('L1');
      expect(params.get('visitType')).toBe('in-person-walk-in');
      expect(params.get('dateFrom')).toBe('2026-01-01');
      expect(params.get('dateTo')).toBe('2026-01-03');
    });
  });

  it('seeds every visit type, including scheduled follow-up, when nothing is persisted', async () => {
    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      const visitTypes = new URLSearchParams(getSearch()).get('visitType')?.split(',') ?? [];
      expect(visitTypes).toContain('in-person-scheduled-follow-up');
    });
  });

  it('one-time migration: legacy persisted filters (no version) get every visit type selected', async () => {
    localStorage.setItem(
      LOCAL_STORAGE_FILTERS_KEY,
      JSON.stringify({ location: [{ id: 'L1' }], visitType: ['in-person-walk-in'] })
    );

    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      const params = new URLSearchParams(getSearch());
      expect(params.get('location')).toBe('L1');
      const visitTypes = params.get('visitType')?.split(',') ?? [];
      expect(visitTypes).toContain('in-person-walk-in');
      expect(visitTypes).toContain('in-person-scheduled-follow-up');
    });
    // the migration is marked done so a later narrowed selection is respected
    expect(JSON.parse(localStorage.getItem(LOCAL_STORAGE_FILTERS_KEY) ?? '{}').version).toBe(1);
  });

  it('defaults the date to today on a fresh session even with other filters persisted', async () => {
    // A new browser session clears sessionStorage but not localStorage; the stale date in
    // localStorage (legacy) must be ignored and the date must fall back to today.
    localStorage.setItem(LOCAL_STORAGE_FILTERS_KEY, JSON.stringify({ location: [{ id: 'L1' }], date: '2020-01-01' }));

    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      const params = new URLSearchParams(getSearch());
      expect(params.get('location')).toBe('L1');
      expect(params.get('dateFrom')).not.toBe('2020-01-01');
      expect(params.get('dateTo')).not.toBe('2020-01-01');
      expect(params.get('dateFrom')).toBeTruthy();
      expect(params.get('dateTo')).toBeTruthy();
    });
  });

  it('drops persisted visit types the project does not offer', async () => {
    localStorage.setItem(
      LOCAL_STORAGE_FILTERS_KEY,
      JSON.stringify({ visitType: ['in-person-walk-in', 'not-an-offered-type'], version: 1 })
    );

    renderFilters('/visits?tab=in-office');

    await waitFor(() => {
      expect(new URLSearchParams(getSearch()).get('visitType')).toBe('in-person-walk-in');
    });
  });

  it('drops visit types from the URL that the project does not offer', async () => {
    renderFilters('/visits?visitType=in-person-walk-in,not-an-offered-type&tab=in-office');

    await waitFor(() => {
      expect(screen.getByTestId('select-input-visitType').textContent).toBe(JSON.stringify(['in-person-walk-in']));
      expect(new URLSearchParams(getSearch()).get('visitType')).toBe('in-person-walk-in');
    });
  });

  it('drops inherited object keys passed as visit types', async () => {
    renderFilters('/visits?visitType=in-person-walk-in,toString,constructor,__proto__&tab=in-office');

    await waitFor(() => {
      expect(screen.getByTestId('select-input-visitType').textContent).toBe(JSON.stringify(['in-person-walk-in']));
    });
  });

  it('does not overwrite filters already present in the URL', async () => {
    localStorage.setItem(LOCAL_STORAGE_FILTERS_KEY, JSON.stringify({ location: [{ id: 'FROM-STORAGE' }] }));

    renderFilters('/visits?location=FROM-URL&tab=in-office');

    // give the effects a chance to run
    await new Promise((r) => setTimeout(r, 50));

    const params = new URLSearchParams(getSearch());
    expect(params.get('location')).toBe('FROM-URL');
    expect(params.get('tab')).toBe('in-office');
  });

  it('recovers from a malformed localStorage value without crashing', async () => {
    localStorage.setItem(LOCAL_STORAGE_FILTERS_KEY, '{not-json');

    expect(() => renderFilters('/visits?tab=in-office')).not.toThrow();

    await waitFor(() => {
      // falls back to default filters (date set, tab preserved)...
      const params = new URLSearchParams(getSearch());
      expect(params.get('tab')).toBe('in-office');
      expect(params.get('dateFrom')).toBeTruthy();
      expect(params.get('dateTo')).toBeTruthy();
    });
    // ...and the corrupt value has been replaced with valid JSON.
    expect(() => JSON.parse(localStorage.getItem(LOCAL_STORAGE_FILTERS_KEY) ?? '')).not.toThrow();
  });
});

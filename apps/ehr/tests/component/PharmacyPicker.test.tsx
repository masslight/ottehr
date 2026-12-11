import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { ErxDirectoryPharmacy, ErxDirectoryQuery, ErxPharmacy } from 'utils/lib/types/api/erx-search.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OnFilePharmacy, PharmacySearch } from '../../src/features/visits/in-person/components/erx/PharmacySearch';

const mocks = vi.hoisted(() => ({ searchPharmacyDirectory: vi.fn() }));

vi.mock('src/hooks/useAuthToken', () => ({ useAuthToken: () => 'user-token' }));
vi.mock('src/api/api', () => ({ searchPharmacyDirectory: mocks.searchPharmacyDirectory }));

const directoryRow = (overrides: Partial<ErxDirectoryPharmacy>): ErxPharmacy =>
  ({
    ncpdpId: '4400001',
    npi: '1234567893',
    name: 'CVS/PHARMACY #7741',
    address1: '1200 S CONGRESS AVE',
    city: 'AUSTIN',
    state: 'TX',
    zipCode: '787041234',
    phone: '5125550142',
    specialties: [],
    ...overrides,
  }) as ErxPharmacy;
const CVS = directoryRow({});
const HEB = directoryRow({ ncpdpId: '4400002', name: 'HEB PHARMACY #612', address1: '2400 S CONGRESS AVE' });
const WALGREENS = directoryRow({ ncpdpId: '4400003', name: 'WALGREENS #09552', address1: '2501 S LAMAR BLVD' });
const NO_NPI = directoryRow({ ncpdpId: '4400004', name: 'NO NPI PHARMACY', address1: '1 MAIN ST', npi: undefined });
const NO_PHONE = directoryRow({
  ncpdpId: '4400006',
  name: 'NO PHONE PHARMACY',
  address1: '2 MAIN ST',
  phone: undefined,
});
const DIRECTORY = [CVS, HEB, WALGREENS, NO_NPI, NO_PHONE];

/** The directory search as the service does it: every word of the query in the name or address; an exact NCPDP ID. */
const searchDirectory = async (_token: string, query: ErxDirectoryQuery): Promise<ErxDirectoryPharmacy[]> =>
  DIRECTORY.filter(
    (row) =>
      (!query.ncpdpId || row.ncpdpId === query.ncpdpId) &&
      (!query.query ||
        query.query
          .toLowerCase()
          .split(/\s+/)
          .every((word) =>
            [row.name, row.address1, row.city, row.state, row.zipCode].join(' ').toLowerCase().includes(word)
          ))
  );

const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

const renderPicker = (props: Partial<Parameters<typeof PharmacySearch>[0]> = {}): ReturnType<typeof vi.fn> => {
  const onPick = vi.fn();
  render(<PharmacySearch onPick={onPick} {...props} />, { wrapper });
  return onPick;
};

const ON_FILE: OnFilePharmacy = { firstName: 'Maria', pharmacy: CVS };

describe('eRx pharmacy picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchPharmacyDirectory.mockImplementation(searchDirectory);
  });

  it('lists the pharmacy on file and the ones sent to before, before anything is typed', async () => {
    const user = userEvent.setup();
    const onPick = renderPicker({
      onFile: ON_FILE,
      sentBefore: [
        { ncpdpId: WALGREENS.ncpdpId, name: 'Walgreens' },
        // No longer in the directory: it can't take e-prescriptions, so it isn't listed.
        { ncpdpId: '4499999', name: 'Closed Pharmacy' },
        // The one on file isn't listed twice.
        { ncpdpId: CVS.ncpdpId, name: 'CVS' },
      ],
    });
    expect(screen.getByText('On file for Maria')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /CVS\/PHARMACY #7741/ })).toBeInTheDocument();
    const walgreens = await screen.findByRole('option', { name: /WALGREENS #09552/ });
    expect(screen.getByText('Sent to before')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.searchPharmacyDirectory).toHaveBeenCalledWith('user-token', { ncpdpId: '4499999' })
    );
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await user.click(walgreens);
    expect(onPick).toHaveBeenCalledWith(WALGREENS);
  });

  it('searches the directory for what’s typed, and picks a result', async () => {
    const user = userEvent.setup();
    const onPick = renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'heb');
    await screen.findByRole('option', { name: /HEB PHARMACY #612/ });
    expect(mocks.searchPharmacyDirectory).toHaveBeenCalledWith('user-token', { query: 'heb' });
    expect(screen.getByText('Pharmacies')).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'HEB PHARMACY #6122400 S CONGRESS AVE, AUSTIN, TX 78704',
    ]);
    await user.click(screen.getByRole('option', { name: /HEB PHARMACY #612/ }));
    expect(onPick).toHaveBeenCalledWith(HEB);
  });

  it('searches from 3 characters', async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'he');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(mocks.searchPharmacyDirectory).not.toHaveBeenCalled();
  });

  it.each(['78704', '4400002', '(512) 555-0142', 'cvs austin'])(
    'searches the directory for "%s" as typed',
    async (typed) => {
      const user = userEvent.setup();
      renderPicker();
      await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), typed);
      await waitFor(() => expect(mocks.searchPharmacyDirectory).toHaveBeenCalledWith('user-token', { query: typed }));
    }
  );

  it('searches nearest the zip it is given first', async () => {
    const user = userEvent.setup();
    renderPicker({ nearZipCode: '78704' });
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'cvs');
    await waitFor(() =>
      expect(mocks.searchPharmacyDirectory).toHaveBeenCalledWith('user-token', { query: 'cvs', nearZipCode: '78704' })
    );
  });

  // A directory row without an NPI or a phone can't be ordered to, so it isn't offered.
  it.each(['no npi', 'no phone'])('leaves out a directory pharmacy with %s', async (typed) => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), typed);
    expect(await screen.findByText('Nothing found for this search criteria')).toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('shows the error when the directory can’t be searched', async () => {
    mocks.searchPharmacyDirectory.mockRejectedValue(new Error('The directory is down'));
    const user = userEvent.setup();
    renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'cvs');
    expect(await screen.findByText('The directory is down')).toBeInTheDocument();
  });
});

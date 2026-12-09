import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { ErxDirectoryPharmacy, ErxDirectoryQuery } from 'utils/lib/types/api/erx-search.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OnFilePharmacy, PharmacySearch } from '../../src/features/visits/in-person/components/erx/PharmacySearch';
import { usePreferredPharmacy } from '../../src/features/visits/shared/hooks/useErxPharmacies';

const mocks = vi.hoisted(() => ({ searchPlaces: vi.fn(), searchPharmacyDirectory: vi.fn() }));

vi.mock('src/hooks/useAuthToken', () => ({ useAuthToken: () => 'user-token' }));
vi.mock('../../src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: () => ({ searchPlaces: mocks.searchPlaces }),
}));
vi.mock('src/api/api', () => ({ searchPharmacyDirectory: mocks.searchPharmacyDirectory }));

const directoryRow = (overrides: Partial<ErxDirectoryPharmacy>): ErxDirectoryPharmacy => ({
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
});
const CVS = directoryRow({});
const HEB = directoryRow({ ncpdpId: '4400002', name: 'HEB PHARMACY #612', address1: '2400 S CONGRESS AVE' });
const WALGREENS = directoryRow({ ncpdpId: '4400003', name: 'WALGREENS #09552', address1: '2501 S LAMAR BLVD' });
const NO_NPI = directoryRow({ ncpdpId: '4400004', name: 'NO NPI PHARMACY', address1: '1 MAIN ST', npi: undefined });
const DIRECTORY = [CVS, HEB, WALGREENS, NO_NPI];

const result = (row: ErxDirectoryPharmacy): Record<string, string> => ({
  ncpdpId: row.ncpdpId,
  npi: row.npi!,
  name: row.name,
  phone: row.phone!,
  address: `${row.address1}, AUSTIN, TX 78704`,
});

// Google's places, for a saved pharmacy picked with Google: CVS and Wilson's (not in the directory).
const PLACES = {
  'place-cvs': {
    name: 'CVS Pharmacy',
    address: '1200 S Congress Ave, Austin, TX',
    number: '1200',
    street: 'S Congress Ave',
  },
  'place-wilson': {
    name: "Wilson's Family Pharmacy",
    address: '418 E Oltorf St, Austin, TX',
    number: '418',
    street: 'E Oltorf St',
  },
} as const;

/** The directory search as the service does it: "contains" on the address and city, exact on the rest. */
const searchDirectory = async (_token: string, query: ErxDirectoryQuery): Promise<ErxDirectoryPharmacy[]> =>
  DIRECTORY.filter(
    (row) =>
      (!query.address || row.address1.toLowerCase().includes(query.address.toLowerCase())) &&
      (!query.city || row.city.toLowerCase().includes(query.city.toLowerCase())) &&
      (!query.state || row.state === query.state) &&
      (!query.zipCode || row.zipCode.includes(query.zipCode)) &&
      (!query.ncpdpId || row.ncpdpId === query.ncpdpId) &&
      (!query.name || row.name.toLowerCase().includes(query.name.toLowerCase())) &&
      (!query.query ||
        query.query
          .toLowerCase()
          .split(/\s+/)
          .every((word) =>
            [row.name, row.address1, row.city, row.state, row.zipCode].join(' ').toLowerCase().includes(word)
          )) &&
      (!query.phone || row.phone === query.phone)
  );

const searchPlaces = async ({
  searchTerm,
  placesId,
}: {
  searchTerm?: string;
  placesId?: string;
}): Promise<unknown> => ({
  pharmacyPlaces: Object.entries(PLACES)
    .filter(([id, place]) =>
      searchTerm ? place.name.toLowerCase().includes(searchTerm.toLowerCase().split(' ')[0]) : id === placesId
    )
    .map(([id, place]) => ({
      placesId: id,
      name: place.name,
      address: place.address,
      ...(placesId
        ? {
            addressComponents: {
              streetNumber: place.number,
              streetLong: place.street,
              streetShort: place.street,
              city: 'Austin',
              stateShort: 'TX',
              zipCode: '78704',
            },
          }
        : {}),
    })),
});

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

const ON_FILE: OnFilePharmacy = {
  firstName: 'Maria',
  saved: { name: 'CVS Pharmacy', address: '1200 S Congress Ave, Austin, TX 78704', primary: true },
  pharmacy: result(CVS) as unknown as OnFilePharmacy['pharmacy'],
};

describe('eRx pharmacy picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchPlaces.mockImplementation(searchPlaces);
    mocks.searchPharmacyDirectory.mockImplementation(searchDirectory);
  });

  it('lists the pharmacy on file and the ones sent to before, before anything is typed', async () => {
    const user = userEvent.setup();
    const onPick = renderPicker({
      onFile: ON_FILE,
      sentBefore: [
        { ncpdpId: WALGREENS.ncpdpId, name: 'Walgreens' },
        { ncpdpId: '4499999', name: 'Closed Pharmacy' },
        // The one on file isn't listed twice.
        { ncpdpId: CVS.ncpdpId, name: 'CVS' },
      ],
    });
    expect(screen.getByText('On file for Maria')).toBeInTheDocument();
    expect(screen.getByText('Sent to before')).toBeInTheDocument();
    const onFile = screen.getByRole('option', { name: /CVS\/PHARMACY #7741 \(preferred\)/ });
    expect(within(onFile).getByText('eRx ✓')).toBeInTheDocument();
    const walgreens = await screen.findByRole('option', { name: /WALGREENS #09552.*eRx ✓/ });
    expect(walgreens).toHaveAttribute('aria-disabled', 'false');
    // No longer in the directory: it can't take e-prescriptions.
    const closed = await screen.findByRole('option', { name: /Closed Pharmacy.*Can't e-prescribe/ });
    expect(closed).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    await user.click(walgreens);
    expect(onPick).toHaveBeenCalledWith(result(WALGREENS));
  });

  it('says on hover why a pharmacy still being looked up can’t be picked yet', async () => {
    const user = userEvent.setup();
    renderPicker({ onFile: { ...ON_FILE, pharmacy: undefined } });
    const onFile = screen.getByRole('option', { name: /CVS Pharmacy \(preferred\)/ });
    expect(onFile).toHaveAttribute('aria-disabled', 'true');
    await user.hover(onFile);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Checking whether it takes e-prescriptions');
  });

  it('shows a saved pharmacy that matches nothing as one that can’t e-prescribe', () => {
    renderPicker({ onFile: { ...ON_FILE, pharmacy: null } });
    const onFile = screen.getByRole('option', { name: /CVS Pharmacy \(preferred\)/ });
    expect(within(onFile).getByText("Can't e-prescribe")).toBeInTheDocument();
    expect(onFile).toHaveAttribute('aria-disabled', 'true');
  });

  // Decision 181: not "Can't e-prescribe".
  it('says a saved pharmacy matching 2 directory pharmacies matches more than one, and lists those in its zip', async () => {
    const user = userEvent.setup();
    const twin = result(directoryRow({ ncpdpId: '4400005', phone: '5125550199' })) as never;
    const onPick = renderPicker({
      onFile: { ...ON_FILE, pharmacy: null, several: { zipCode: '78704', matches: [result(CVS) as never, twin] } },
    });
    expect(
      screen.getByText('More than one pharmacy matches CVS Pharmacy. Pick the right one below.')
    ).toBeInTheDocument();
    expect(await screen.findByText('Can receive e-prescriptions in 78704')).toBeInTheDocument();
    expect(screen.queryByText("Can't e-prescribe")).not.toBeInTheDocument();
    // Decision 192: the matches first, each with its phone, then the rest of the zip.
    expect(screen.getByText('Matches CVS Pharmacy')).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'CVS/PHARMACY #77411200 S CONGRESS AVE, AUSTIN, TX 78704 · (512) 555-0142',
      'CVS/PHARMACY #77411200 S CONGRESS AVE, AUSTIN, TX 78704 · (512) 555-0199',
      'HEB PHARMACY #6122400 S CONGRESS AVE, AUSTIN, TX 78704',
      'WALGREENS #095522501 S LAMAR BLVD, AUSTIN, TX 78704',
    ]);
    await user.click(screen.getByRole('option', { name: /HEB PHARMACY #612/ }));
    expect(onPick).toHaveBeenCalledWith(result(HEB));
  });

  // Decision 196: a pharmacy this visit already sent to isn't lost under the matches.
  it('still lists the ones sent to before under a saved pharmacy’s matches', async () => {
    const twin = result(directoryRow({ ncpdpId: '4400005', phone: '5125550199' })) as never;
    renderPicker({
      onFile: { ...ON_FILE, pharmacy: null, several: { zipCode: '78704', matches: [result(CVS) as never, twin] } },
      sentBefore: [{ ncpdpId: WALGREENS.ncpdpId, name: 'Walgreens' }],
    });
    expect(await screen.findByText('Sent to before')).toBeInTheDocument();
    await screen.findByText('Can receive e-prescriptions in 78704');
    await screen.findByRole('option', { name: /WALGREENS #09552.*eRx ✓/ });
    // Once each: the one sent to before isn't listed again with its zip.
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'CVS/PHARMACY #77411200 S CONGRESS AVE, AUSTIN, TX 78704 · (512) 555-0142',
      'CVS/PHARMACY #77411200 S CONGRESS AVE, AUSTIN, TX 78704 · (512) 555-0199',
      'WALGREENS #09552eRx ✓2501 S LAMAR BLVD, AUSTIN, TX 78704',
      'HEB PHARMACY #6122400 S CONGRESS AVE, AUSTIN, TX 78704',
    ]);
  });

  it('searches the directory for what’s typed, and picks a result', async () => {
    const user = userEvent.setup();
    const onPick = renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'heb');
    expect(await screen.findByText('Pharmacies that take e-prescriptions')).toBeInTheDocument();
    expect(mocks.searchPharmacyDirectory).toHaveBeenCalledWith('user-token', { query: 'heb' });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'HEB PHARMACY #6122400 S CONGRESS AVE, AUSTIN, TX 78704',
    ]);
    await user.click(screen.getByRole('option', { name: /HEB PHARMACY #612/ }));
    expect(onPick).toHaveBeenCalledWith(result(HEB));
    expect(mocks.searchPlaces).not.toHaveBeenCalled();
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

  // A directory row without an NPI can't be ordered to, so it isn't offered.
  it('leaves out a directory pharmacy with no NPI', async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(screen.getByRole('combobox', { name: 'Pharmacy' }), 'no npi');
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

describe('preferred pharmacy lookup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchPlaces.mockImplementation(searchPlaces);
    mocks.searchPharmacyDirectory.mockImplementation(searchDirectory);
  });

  it('matches a pharmacy picked with Google by its place', async () => {
    const saved = {
      name: 'CVS Pharmacy',
      address: '1200 S Congress Ave, Austin, TX 78704, USA',
      placesId: 'place-cvs',
    };
    const { result: hook } = renderHook(() => usePreferredPharmacy('patient-1', saved), { wrapper });
    await waitFor(() => expect(hook.current.data).toEqual(result(CVS)));
    expect(mocks.searchPlaces).toHaveBeenCalledWith({ placesId: 'place-cvs', skipErxMatch: true });
  });

  it('matches a pharmacy entered by hand by its saved address', async () => {
    const saved = { name: 'H-E-B Pharmacy', address: '2400 South Congress Avenue, Austin, TX 78704' };
    const { result: hook } = renderHook(() => usePreferredPharmacy('patient-1', saved), { wrapper });
    await waitFor(() => expect(hook.current.data).toEqual(result(HEB)));
    expect(mocks.searchPlaces).not.toHaveBeenCalled();
  });

  it('is null when the saved pharmacy matches nothing', async () => {
    const saved = { name: "Wilson's Family Pharmacy", address: '418 E Oltorf St, Austin, TX 78704' };
    const { result: hook } = renderHook(() => usePreferredPharmacy('patient-1', saved), { wrapper });
    await waitFor(() => expect(hook.current.data).toBeNull());
  });

  // Decisions 202/206.
  it('matches the saved pharmacy to the one directory row with an NPI, by its address or its place', async () => {
    const twin = directoryRow({ ncpdpId: '4400005', phone: '5125550199', npi: undefined });
    mocks.searchPharmacyDirectory.mockImplementation(async (token: string, query: ErxDirectoryQuery) => [
      ...(await searchDirectory(token, query)),
      ...(query.address === '1200 s' ? [twin] : []),
    ]);
    const typed = { name: 'CVS Pharmacy', address: '1200 S Congress Ave, Austin, TX 78704' };
    const { result: byAddress } = renderHook(() => usePreferredPharmacy('patient-1', typed), { wrapper });
    await waitFor(() => expect(byAddress.current.data).toEqual(result(CVS)));
    const picked = { ...typed, placesId: 'place-cvs' };
    const { result: byPlace } = renderHook(() => usePreferredPharmacy('patient-2', picked), { wrapper });
    await waitFor(() => expect(byPlace.current.data).toEqual(result(CVS)));
  });

  it('is null when the saved pharmacy matches 2 directory rows with no NPI', async () => {
    mocks.searchPharmacyDirectory.mockResolvedValue([
      { ...CVS, npi: undefined },
      { ...CVS, ncpdpId: '4400005', npi: undefined },
    ]);
    const typed = { name: 'CVS Pharmacy', address: '1200 S Congress Ave, Austin, TX 78704' };
    const { result: byAddress } = renderHook(() => usePreferredPharmacy('patient-1', typed), { wrapper });
    await waitFor(() => expect(byAddress.current.isSuccess).toBe(true));
    expect(byAddress.current.data).toBeNull();
    const picked = { ...typed, placesId: 'place-cvs' };
    const { result: byPlace } = renderHook(() => usePreferredPharmacy('patient-2', picked), { wrapper });
    await waitFor(() => expect(byPlace.current.isSuccess).toBe(true));
    expect(byPlace.current.data).toBeNull();
  });

  it('says when more than one directory pharmacy matches the saved pharmacy, by its address or its place', async () => {
    const twin = directoryRow({ ncpdpId: '4400005', phone: '5125550199' });
    mocks.searchPharmacyDirectory.mockImplementation(async (token: string, query: ErxDirectoryQuery) => [
      ...(await searchDirectory(token, query)),
      ...(query.address === '1200 s' ? [twin] : []),
    ]);
    const several = { several: true, zipCode: '78704', matches: [result(CVS), result(twin)] };
    const typed = { name: 'CVS Pharmacy', address: '1200 S Congress Ave, Austin, TX 78704' };
    const { result: byAddress } = renderHook(() => usePreferredPharmacy('patient-1', typed), { wrapper });
    await waitFor(() => expect(byAddress.current.data).toEqual(several));
    const picked = { ...typed, placesId: 'place-cvs' };
    const { result: byPlace } = renderHook(() => usePreferredPharmacy('patient-2', picked), { wrapper });
    await waitFor(() => expect(byPlace.current.data).toEqual(several));
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HealthcareService } from 'fhir/r4b';
import { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GROUP_ALL_LOCATIONS_SYSTEM, SCHEDULE_STRATEGY_SYSTEM } from 'utils/lib/fhir/constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulesTable } from '../../src/components/schedule/SchedulesTable';
import CreateProviderGroupPage from '../../src/pages/CreateProviderGroupPage';
import CreateSchedulePage from '../../src/pages/CreateSchedulePage';
import GroupPage from '../../src/pages/GroupPage';

const GROUP_ID = '00000000-0000-4000-8000-0000000000c1';
const LA = '00000000-0000-4000-8000-0000000000a1';
const NY = '00000000-0000-4000-8000-0000000000a2';
const SCHEDULE_ID = '00000000-0000-4000-8000-0000000000e1';

const api = vi.hoisted(() => ({
  createProviderGroup: vi.fn(),
  updateGroup: vi.fn(),
  toggleGroupActive: vi.fn(),
  listServiceCategories: vi.fn(),
  listScheduleOwners: vi.fn(),
  listProviderGroups: vi.fn(),
  createSchedule: vi.fn(),
  getEmployees: vi.fn(),
}));
const fhir = vi.hoisted(() => ({ get: vi.fn(), search: vi.fn() }));
// One stable clients object: a fresh one per render would re-run every effect that depends on `oystehr`.
const clients = vi.hoisted(() => ({ oystehr: { fhir }, oystehrZambda: {} }));
const navigate = vi.hoisted(() => vi.fn());

vi.mock('../../src/api/api', async () => ({ ...(await vi.importActual('../../src/api/api')), ...api }));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('../../src/layout/PageContainer', () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('react-router-dom')),
  useNavigate: () => navigate,
}));

const group = (strategy: 'owns' | 'pools-providers', allLocations = false): HealthcareService => ({
  resourceType: 'HealthcareService',
  id: GROUP_ID,
  active: true,
  name: 'Lab',
  location: [{ reference: `Location/${LA}` }],
  characteristic: [
    { coding: [{ system: GROUP_ALL_LOCATIONS_SYSTEM, code: String(allLocations) }] },
    { coding: [{ system: SCHEDULE_STRATEGY_SYSTEM, code: strategy }] },
  ],
});
const locations = [
  { resourceType: 'Location', id: LA, name: 'Los Angeles', status: 'active' },
  { resourceType: 'Location', id: NY, name: 'New York', status: 'active' },
];
const owners = (schedules: { id: string; displayName?: string; active?: boolean }[]): unknown => ({
  list: [
    {
      owner: { resourceType: 'HealthcareService', id: GROUP_ID, name: 'Lab', active: true },
      schedules: schedules.map((s) => ({ resourceType: 'Schedule', timezone: 'America/New_York', ...s })),
    },
  ],
});
const locationOwners = {
  list: locations.map((l) => ({
    owner: { resourceType: 'Location', id: l.id, name: l.name, active: true },
    schedules: [{ resourceType: 'Schedule', id: `sched-${l.id}`, timezone: 'America/New_York', active: true }],
  })),
};

const wrap = (ui: ReactNode, url: string, path: string): ReturnType<typeof render> =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );

beforeEach(() => {
  fhir.get.mockResolvedValue(group('owns'));
  // Empty pages for the group page's provider/location searches, but the attached location by id.
  fhir.search.mockImplementation(async ({ resourceType, params }: { resourceType: string; params: any[] }) => {
    const byId = resourceType === 'Location' && params.some((p) => p.name === '_id');
    const matches = byId ? locations : resourceType === 'Location' ? locations : [];
    return {
      entry: matches.map((r) => ({ resource: r, search: { mode: 'match' } })),
      total: matches.length,
      unbundle: () => matches,
    };
  });
  api.listServiceCategories.mockResolvedValue({ serviceCategories: [] });
  api.listScheduleOwners.mockImplementation(async ({ ownerType }: { ownerType: string }) =>
    ownerType === 'HealthcareService' ? owners([]) : ownerType === 'Location' ? locationOwners : { list: [] }
  );
  api.listProviderGroups.mockResolvedValue({
    groups: [
      {
        id: GROUP_ID,
        name: 'Lab',
        active: true,
        poolsAllProviders: false,
        locationNames: ['Los Angeles'],
        locationIds: [LA],
        ownSchedule: true,
        providerCount: 0,
        serviceLabels: [],
      },
    ],
  });
  api.getEmployees.mockResolvedValue({ employees: [] });
  api.createProviderGroup.mockResolvedValue({ id: GROUP_ID });
  api.updateGroup.mockResolvedValue({ group: group('owns') });
  api.createSchedule.mockResolvedValue({ id: SCHEDULE_ID });
});
afterEach(() => vi.clearAllMocks());

describe('Add provider group', () => {
  it('offers "No one: the group has its own schedule" and saves the owns strategy', async () => {
    const user = userEvent.setup();
    wrap(<CreateProviderGroupPage />, '/admin/provider-groups/add', '/admin/provider-groups/add');
    await user.type(screen.getByLabelText(/Name/), 'Lab');
    await user.click(screen.getByLabelText('No one: the group has its own schedule'));
    await user.click(screen.getByRole('button', { name: 'Create group' }));
    await waitFor(() =>
      expect(api.createProviderGroup).toHaveBeenCalledWith(
        { name: 'Lab', allLocations: false, locationIds: undefined, strategy: 'owns' },
        expect.anything()
      )
    );
    expect(navigate).toHaveBeenCalledWith(`/admin/group/id/${GROUP_ID}`);
  });
});

describe("Group page: a group's own schedule", () => {
  const url = `/admin/group/id/${GROUP_ID}`;
  const path = '/admin/group/id/:group-id';

  it('says the group books on its own schedule, hides the provider controls and shows the Schedules card', async () => {
    wrap(<GroupPage />, url, path);
    // Group Locations is hidden here, so the intro doesn't point to locations below.
    await screen.findByText(
      "This group books on its own schedule. Patients booking through its link get a time on the group's schedule, limited to the services configured below."
    );
    expect(screen.getByLabelText('No one: the group has its own schedule')).toBeChecked();
    expect(screen.getByLabelText('Group Locations')).not.toBeVisible();
    expect(screen.queryByText('Include all locations')).toBeNull();
    const card = await screen.findByTestId('group-schedule-list');
    expect(within(card).getByRole('button', { name: 'Set up scheduling' })).toBeTruthy();
    expect(within(card).getByText(/No schedule configured yet/)).toBeTruthy();
  });

  it('lists its schedules with a pencil to the schedule page, and Add another schedule opens Add schedule', async () => {
    const user = userEvent.setup();
    api.listScheduleOwners.mockImplementation(async ({ ownerType }: { ownerType: string }) =>
      ownerType === 'HealthcareService' ? owners([{ id: SCHEDULE_ID, displayName: 'Lab @ Los Angeles' }]) : { list: [] }
    );
    wrap(<GroupPage />, url, path);
    const card = await screen.findByTestId('group-schedule-list');
    expect(within(card).getByText('Lab @ Los Angeles')).toBeTruthy();
    expect(within(card).getByText('All services')).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Edit schedule' })).toHaveAttribute(
      'href',
      `/admin/schedule/id/${SCHEDULE_ID}`
    );
    await user.click(within(card).getByRole('button', { name: 'Add another schedule' }));
    expect(navigate).toHaveBeenCalledWith(`/admin/schedule/add?group=${GROUP_ID}`);
  });

  it('warns before switching a pooled group to its own schedule, then saves the strategy after a confirm', async () => {
    const user = userEvent.setup();
    fhir.get.mockResolvedValue(group('pools-providers', true));
    wrap(<GroupPage />, url, path);
    await screen.findByText(/This provider group pools availability/);
    expect(screen.getByLabelText('All active providers')).toBeChecked();
    expect(screen.queryByTestId('group-schedule-list')).toBeNull();
    await user.click(screen.getByLabelText('No one: the group has its own schedule'));
    const note = screen.getByTestId('group-switch-warning');
    expect(note.textContent).toContain(
      "Patients booking through this group's link will get times on the group's own schedule instead of its providers' schedules. Visits already booked stay with their providers."
    );
    expect(note.textContent).toContain(
      'The group has no schedule yet, so its link offers no times until one is set up.'
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.updateGroup).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Change how this group books?')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Confirm change' }));
    await waitFor(() =>
      expect(api.updateGroup).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ groupId: GROUP_ID, strategy: 'owns', allLocations: false })
      )
    );
  });

  it('warns the other way round when an own-schedule group goes back to pooling', async () => {
    const user = userEvent.setup();
    wrap(<GroupPage />, url, path);
    await screen.findByText(/This group books on its own schedule/);
    await user.click(screen.getByLabelText('All active providers'));
    expect(screen.getByTestId('group-switch-warning').textContent).toBe(
      "Patients booking through this group's link will get times on its providers' schedules instead of the group's own schedule. Visits already booked stay on the group's schedule."
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm change' }));
    await waitFor(() =>
      expect(api.updateGroup).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ strategy: 'pools-providers', allLocations: true })
      )
    );
  });

  it('saves an own-schedule group without a warning or confirm when the choice is unchanged', async () => {
    const user = userEvent.setup();
    wrap(<GroupPage />, url, path);
    await screen.findByText(/This group books on its own schedule/);
    expect(screen.queryByTestId('group-switch-warning')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateGroup).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ strategy: 'owns' }))
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Add schedule for a group', () => {
  it('skips the owner step, limits Location to the group’s offices and creates the group’s schedule', async () => {
    const user = userEvent.setup();
    wrap(<CreateSchedulePage />, `/admin/schedule/add?group=${GROUP_ID}`, '/admin/schedule/add');
    expect(screen.queryByText('What owns this schedule?')).toBeNull();
    await screen.findByDisplayValue('Lab');
    expect(screen.getByLabelText(/Group/)).toBeDisabled();
    await user.click(screen.getByLabelText(/Location/));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Los Angeles']);
    await user.click(options[0]);
    expect(screen.getByLabelText(/Name/)).toHaveValue('Lab @ Los Angeles');
    await user.click(screen.getByRole('button', { name: 'Create schedule' }));
    await waitFor(() =>
      expect(api.createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: GROUP_ID,
          ownerType: 'HealthcareService',
          displayName: 'Lab @ Los Angeles',
          locationId: LA,
        }),
        expect.anything()
      )
    );
    expect(navigate).toHaveBeenCalledWith(`/admin/schedule/id/${SCHEDULE_ID}`);
  });

  it('ignores a malformed group id', () => {
    wrap(<CreateSchedulePage />, '/admin/schedule/add?group=HealthcareService/x', '/admin/schedule/add');
    expect(screen.getByText('What owns this schedule?')).toBeTruthy();
    expect(api.listProviderGroups).not.toHaveBeenCalled();
  });
});

describe('Admin › Schedules', () => {
  it('lists a group with its own schedule like a provider, and the Type filter offers Groups', async () => {
    const user = userEvent.setup();
    api.listScheduleOwners.mockImplementation(async ({ ownerType }: { ownerType: string }) =>
      ownerType === 'HealthcareService'
        ? owners([{ id: SCHEDULE_ID, displayName: 'Lab @ Los Angeles', active: true }])
        : ownerType === 'Location'
        ? locationOwners
        : { list: [] }
    );
    wrap(<SchedulesTable />, '/admin/schedules', '/admin/schedules');
    const groupRow = (await screen.findByText('Lab')).closest('tr')!;
    expect(within(groupRow).getByText('1 schedule')).toBeTruthy();
    await user.click(within(groupRow).getByRole('button', { name: 'expand' }));
    expect(screen.getByText('· Lab @ Los Angeles')).toBeTruthy();
    await user.click(within(groupRow).getByRole('button', { name: 'manage Lab' }));
    expect(navigate).toHaveBeenCalledWith(`/admin/group/id/${GROUP_ID}`);
    await user.click(within(groupRow).getByRole('button', { name: 'add schedule for Lab' }));
    expect(navigate).toHaveBeenCalledWith(`/admin/schedule/add?group=${GROUP_ID}`);
    expect(screen.getByText('New York')).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    await user.click(await screen.findByRole('option', { name: 'Groups' }));
    expect(screen.queryByText('New York')).toBeNull();
    expect(screen.getByText('Lab')).toBeTruthy();
  });
});
